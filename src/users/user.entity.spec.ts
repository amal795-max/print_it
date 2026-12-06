import {
  DataSource,
  type EntityManager,
  SelectQueryBuilder,
  UpdateQueryBuilder,
} from 'typeorm';
import { beforeAll, expect, it, vi } from 'vitest';
import { User } from './user.entity.js';
import { UsersService } from './users.service.js';

class OfflineDataSource extends DataSource {
  loadMetadata() {
    return this.buildMetadatas();
  }
}

const dataSource = new OfflineDataSource({
  type: 'postgres',
  entities: [User],
});

beforeAll(async () => {
  await dataSource.loadMetadata();
});

it('maps the aligned schema and keeps secrets excluded by default', () => {
  const metadata = dataSource.getMetadata(User);
  expect(metadata.tableName).toBe('users');
  expect(
    metadata.columns.map(
      ({ propertyName, databaseName, type, length, isNullable, isSelect }) => [
        propertyName,
        databaseName,
        type,
        length,
        isNullable,
        isSelect,
      ],
    ),
  ).toEqual([
    ['id', 'id', 'uuid', '', false, true],
    ['fullName', 'full_name', 'varchar', '150', false, true],
    ['email', 'email', 'varchar', '255', false, true],
    ['phone', 'phone', 'varchar', '30', false, true],
    ['passwordHash', 'password_hash', 'text', '', false, false],
    ['role', 'role', 'varchar', '16', false, true],
    ['isVerified', 'is_verified', 'boolean', '', false, true],
    ['otp', 'otp_hash', 'varchar', '', true, false],
    ['otpExpiresAt', 'otp_expires_at', 'timestamptz', '', true, true],
    ['createdAt', 'created_at', 'timestamptz', '', false, true],
    ['updatedAt', 'updated_at', 'timestamptz', '', false, true],
    ['credentialVersion', 'credential_version', 'integer', '', false, true],
  ]);
  const defaults = Object.fromEntries(
    metadata.columns.map(({ databaseName, default: value }) => [
      databaseName,
      typeof value === 'function' ? value() : value,
    ]),
  );
  expect(defaults).toMatchObject({
    id: 'gen_random_uuid()',
    full_name: undefined,
    role: 'CUSTOMER',
    is_verified: false,
    created_at: 'now()',
    updated_at: 'now()',
    credential_version: 1,
  });
  expect(metadata.uniques.map(({ name }) => name)).toEqual(['UQ_users_phone']);
  expect(metadata.checks).toContainEqual(
    expect.objectContaining({ name: 'users_role_check' }),
  );
  expect(metadata.indices).toContainEqual(
    expect.objectContaining({ name: 'users_email_ci_uq', synchronize: false }),
  );
});

it.each([
  ['findByEmail', undefined],
  ['findByEmailWithOtp', 'otp_hash'],
  ['findByEmailWithPassword', 'password_hash'],
] as const)(
  'binds a mixed-case email and selects the right columns for %s',
  async (method, secret) => {
    const email = '  MixedCase@example.com  ';
    const getOne = vi
      .spyOn(SelectQueryBuilder.prototype, 'getOne')
      .mockImplementation(async function (this: SelectQueryBuilder<User>) {
        const [sql, values] = this.getQueryAndParameters();
        expect(sql).toMatch(
          /lower\(btrim\("user"\."email"\)\) = lower\(btrim\(\$1\)\)/i,
        );
        expect(values).toEqual([email]);
        expect(sql).not.toContain(email.trim());
        expect(sql.includes('."otp_hash"')).toBe(secret === 'otp_hash');
        expect(sql.includes('."password_hash"')).toBe(
          secret === 'password_hash',
        );
        return null;
      });
    try {
      const service = new UsersService(dataSource.getRepository(User));
      await service[method](email);
      expect(getOne).toHaveBeenCalledOnce();
    } finally {
      getOne.mockRestore();
    }
  },
);

it('generates one conditional OTP update against the renamed columns', async () => {
  const execute = vi
    .spyOn(UpdateQueryBuilder.prototype, 'execute')
    .mockImplementation(async function (this: UpdateQueryBuilder<User>) {
      const [sql, values] = this.getQueryAndParameters();
      expect(sql).toBe(
        'UPDATE "users" SET "is_verified" = $1, "otp_hash" = $2, "otp_expires_at" = $3 WHERE ("id" = $4 AND "otp_hash" = $5 AND "otp_expires_at" > clock_timestamp() AND "is_verified" = $6)',
      );
      expect(values.slice(1)).toEqual([
        null,
        null,
        'user-id',
        'expected-hash',
        false,
      ]);
      return { affected: 1, raw: [], generatedMaps: [] };
    });
  try {
    const service = new UsersService(dataSource.getRepository(User));
    await expect(service.consumeOtp('user-id', 'expected-hash')).resolves.toBe(
      true,
    );
    expect(execute).toHaveBeenCalledOnce();
  } finally {
    execute.mockRestore();
  }
});

it.each([undefined, 60_000])(
  'locks OTP issuance and publishes only the selected hash version (cooldown %s)',
  async (cooldownMs) => {
    const repository = dataSource.getRepository(User);
    const previousHash = cooldownMs === undefined ? null : 'prior-hash';
    const query = vi.fn().mockResolvedValue([{ acquired: true }]);
    const manager = {
      query,
      getRepository: () => repository,
    } as unknown as EntityManager;
    const transaction = vi
      .spyOn(repository.manager, 'transaction')
      .mockImplementation(async (...args) => {
        expect(args[0]).toBe('READ COMMITTED');
        return (
          args[1] as (transactionManager: EntityManager) => Promise<unknown>
        )(manager);
      });
    const read = vi
      .spyOn(SelectQueryBuilder.prototype, 'getOne')
      .mockImplementation(async function (this: SelectQueryBuilder<User>) {
        const [sql, parameters] = this.getQueryAndParameters();
        expect(sql).toContain('"user"."id" = $1 AND "user"."is_verified" = $2');
        if (cooldownMs === undefined) {
          expect(sql).toContain(
            '"user"."otp_hash" IS NULL AND "user"."otp_expires_at" IS NULL',
          );
          expect(parameters).toEqual(['user-id', false]);
        } else {
          expect(sql).toContain(
            '"user"."otp_expires_at" IS NULL OR "user"."otp_expires_at" <= clock_timestamp()',
          );
          expect(parameters).toEqual(['user-id', false, 540_000]);
        }
        return { email: 'user@example.com', otp: previousHash } as User;
      });
    const deliver = vi.fn().mockResolvedValue('replacement-hash');
    const execute = vi
      .spyOn(UpdateQueryBuilder.prototype, 'execute')
      .mockImplementation(async function (this: UpdateQueryBuilder<User>) {
        expect(deliver).toHaveBeenCalledExactlyOnceWith('user@example.com');
        const [sql, parameters] = this.getQueryAndParameters();
        expect(sql).toContain(
          'UPDATE "users" SET "otp_hash" = $1, "otp_expires_at" = clock_timestamp() + $2',
        );
        expect(sql).toContain(
          'WHERE ("id" = $3 AND "is_verified" = $4 AND "otp_hash" ' +
            (previousHash ? '= $5)' : 'IS NULL)'),
        );
        expect(parameters).toEqual([
          'replacement-hash',
          600_000,
          'user-id',
          false,
          ...(previousHash ? [previousHash] : []),
        ]);
        return { affected: 1, raw: [], generatedMaps: [] };
      });

    try {
      await new UsersService(repository).issueOtpAfterDelivery(
        'user-id',
        { ttlMs: 600_000, cooldownMs },
        deliver,
      );
      expect(query).toHaveBeenCalledExactlyOnceWith(
        cooldownMs === undefined
          ? 'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))'
          : 'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS acquired',
        ['print-it:otp-issuance:user-id'],
      );
      expect(execute).toHaveBeenCalledOnce();
    } finally {
      transaction.mockRestore();
      read.mockRestore();
      execute.mockRestore();
    }
  },
);
