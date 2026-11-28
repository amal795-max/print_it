import type { QueryRunner } from 'typeorm';
import { expect, it, vi } from 'vitest';
import { AlignUserSchema1795824000000 } from './migrations/1795824000000-AlignUserSchema.js';

const migration = new AlignUserSchema1795824000000();
const passingPreflight = {
  email_collision: false,
  overlength: false,
  invalid_role: false,
};

function recordingRunner(isTransactionActive = true) {
  const query = vi
    .fn<(sql: string) => Promise<unknown>>()
    .mockResolvedValue([]);
  const runner = { isTransactionActive, query } as unknown as QueryRunner;
  return { runner, query };
}

it.each(['up', 'down'] as const)(
  'refuses %s without a transaction',
  async (direction) => {
    const { runner, query } = recordingRunner(false);
    await expect(migration[direction](runner)).rejects.toThrow(
      'requires a TypeORM migration transaction',
    );
    expect(query).not.toHaveBeenCalled();
  },
);

it.each([
  ['email_collision', 'collide after trimming'],
  ['overlength', 'exceeds the target length'],
  ['invalid_role', 'outside CUSTOMER and ADMIN'],
] as const)('stops before schema changes on %s', async (flag, message) => {
  const { runner, query } = recordingRunner();
  query
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ ...passingPreflight, [flag]: true }]);

  await expect(migration.up(runner)).rejects.toThrow(message);
  expect(query).toHaveBeenCalledTimes(2);
  expect(query).toHaveBeenNthCalledWith(
    1,
    'LOCK TABLE "users" IN ACCESS EXCLUSIVE MODE',
  );
  expect(query).toHaveBeenNthCalledWith(
    2,
    expect.stringContaining(
      'GROUP BY lower(btrim("email")) HAVING count(*) > 1',
    ),
  );
});

it('renames in place, backfills before requiring timestamps, and replaces the email constraint without dropping phone uniqueness', async () => {
  const { runner, query } = recordingRunner();
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([passingPreflight]);

  await migration.up(runner);

  const statements = query.mock.calls.map(([sql]) => sql);
  expect(statements.filter((sql) => sql.includes('RENAME COLUMN'))).toEqual([
    'ALTER TABLE "users" RENAME COLUMN "fullName" TO "full_name"',
    'ALTER TABLE "users" RENAME COLUMN "passwordHash" TO "password_hash"',
    'ALTER TABLE "users" RENAME COLUMN "isVerified" TO "is_verified"',
    'ALTER TABLE "users" RENAME COLUMN "createdAt" TO "created_at"',
    'ALTER TABLE "users" RENAME COLUMN "otp" TO "otp_hash"',
    'ALTER TABLE "users" RENAME COLUMN "otpExpiresAt" TO "otp_expires_at"',
  ]);
  const backfill = statements.indexOf(
    'UPDATE "users" SET "updated_at" = "created_at"',
  );
  expect(backfill).toBeGreaterThan(0);
  expect(statements[backfill + 1]).toContain(
    'ALTER COLUMN "updated_at" SET NOT NULL',
  );
  expect(statements.slice(-2)).toEqual([
    'CREATE UNIQUE INDEX "users_email_ci_uq" ON "users" (lower(btrim("email")))',
    'ALTER TABLE "users" DROP CONSTRAINT "UQ_users_email"',
  ]);
  expect(statements.join('\n')).not.toMatch(
    /DROP CONSTRAINT "UQ_users_phone"|UPDATE "users" SET "email"/,
  );
});

it('refuses rollback when distinct update timestamps would be lost', async () => {
  const { runner, query } = recordingRunner();
  query
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ distinct_timestamps: true }]);

  await expect(migration.down(runner)).rejects.toThrow(
    'updated_at contains values distinct from created_at',
  );
  expect(query).toHaveBeenCalledTimes(2);
});

it('restores raw email uniqueness, the old name default, and the old OTP columns on rollback', async () => {
  const { runner, query } = recordingRunner();
  query
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([{ distinct_timestamps: false }]);

  await migration.down(runner);

  expect(query).toHaveBeenNthCalledWith(
    3,
    'ALTER TABLE "users" ADD CONSTRAINT "UQ_users_email" UNIQUE ("email")',
  );
  expect(query).toHaveBeenNthCalledWith(4, 'DROP INDEX "users_email_ci_uq"');
  expect(query).toHaveBeenNthCalledWith(
    5,
    expect.stringContaining(`ALTER COLUMN "full_name" SET DEFAULT ''`),
  );
  expect(query).toHaveBeenCalledWith(
    'ALTER TABLE "users" RENAME COLUMN "otp_hash" TO "otp"',
  );
  expect(query).toHaveBeenCalledWith(
    'ALTER TABLE "users" RENAME COLUMN "otp_expires_at" TO "otpExpiresAt"',
  );
});
