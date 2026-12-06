import { randomBytes } from 'node:crypto';
import { compare, getRounds } from 'bcrypt';
import { DataSource, type EntityManager, type FindOperator } from 'typeorm';
import { afterEach, expect, it, vi } from 'vitest';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { hashUserPassword } from '../users/user-password.js';
import { User } from '../users/user.entity.js';
import { seedDevelopmentAccounts } from './seed-dev.js';

type AccountRow = Pick<
  User,
  'fullName' | 'email' | 'phone' | 'passwordHash' | 'role' | 'isVerified'
>;

const password = () => `${randomBytes(16).toString('hex')}Aa1!`;

function seedEnv() {
  return {
    NODE_ENV: 'development',
    PRINT_IT_DEV_SEED: '1',
    DB_HOST: '127.0.0.1',
    DB_NAME: 'print_it_dev',
    DB_PASSWORD: password(),
    DEV_SEED_CUSTOMER_FULL_NAME: 'Local Seed Customer',
    DEV_SEED_CUSTOMER_EMAIL: 'seed.customer@example.test',
    DEV_SEED_CUSTOMER_PHONE: '+12025550101',
    DEV_SEED_CUSTOMER_PASSWORD: password(),
    DEV_SEED_ADMIN_FULL_NAME: 'Local Seed Admin',
    DEV_SEED_ADMIN_EMAIL: 'seed.admin@example.test',
    DEV_SEED_ADMIN_PHONE: '+12025550102',
    DEV_SEED_ADMIN_PASSWORD: password(),
  };
}

function mockDatabase(rows: AccountRow[] = []) {
  const where = vi.fn(
    ([{ email }, { phone }]: [
      { email: FindOperator<string> },
      { phone: string },
    ]) => ({
      getMany: async () =>
        rows.filter(
          (row) =>
            row.email.trim().toLowerCase() ===
              email.objectLiteralParameters?.email.toLowerCase() ||
            row.phone === phone,
        ),
    }),
  );
  const addSelect = vi.fn(() => ({ where }));
  const insert = vi.fn(async (newRows: AccountRow[]) => {
    rows.push(...newRows);
  });
  const manager = {
    query: vi.fn().mockResolvedValue([{ database_name: 'print_it_dev' }]),
    getRepository: vi.fn(() => ({
      createQueryBuilder: () => ({ addSelect }),
      insert,
    })),
  };
  const initialize = vi
    .spyOn(DataSource.prototype, 'initialize')
    .mockImplementation(async function (this: DataSource) {
      return this;
    });
  const transaction = vi
    .spyOn(DataSource.prototype, 'transaction')
    .mockImplementation(async (isolationOrCallback, callback?) => {
      expect(isolationOrCallback).toBe('READ COMMITTED');
      if (!callback) throw new Error('Expected transaction callback');
      return callback(manager as unknown as EntityManager);
    });
  const destroy = vi.spyOn(DataSource.prototype, 'destroy').mockResolvedValue();
  return {
    initialize,
    destroy,
    transaction,
    manager,
    insert,
    rows,
    where,
    addSelect,
  };
}

afterEach(() => vi.restoreAllMocks());

it('inserts verified accounts with canonical roles and bcrypt hashes, then skips them on rerun', async () => {
  const env = seedEnv();
  const db = mockDatabase();

  await expect(seedDevelopmentAccounts(env)).resolves.toBe(2);
  expect(db.manager.getRepository).toHaveBeenCalledWith(User);
  expect(db.manager.query).toHaveBeenNthCalledWith(
    1,
    'SELECT current_database() AS database_name',
  );
  expect(db.manager.query).toHaveBeenCalledWith(
    'LOCK TABLE "users" IN SHARE ROW EXCLUSIVE MODE',
  );
  expect(db.addSelect).toHaveBeenCalledWith('user.passwordHash');
  const [[[{ email }]]] = db.where.mock.calls;
  expect(email.getSql?.('"email"')).toBe(
    'lower(btrim("email")) = lower(btrim(:email))',
  );
  expect(db.rows.map(({ passwordHash: _passwordHash, ...row }) => row)).toEqual([
    {
      role: UserRole.CUSTOMER,
      fullName: env.DEV_SEED_CUSTOMER_FULL_NAME,
      email: env.DEV_SEED_CUSTOMER_EMAIL,
      phone: env.DEV_SEED_CUSTOMER_PHONE,
      isVerified: true,
    },
    {
      role: UserRole.ADMIN,
      fullName: env.DEV_SEED_ADMIN_FULL_NAME,
      email: env.DEV_SEED_ADMIN_EMAIL,
      phone: env.DEV_SEED_ADMIN_PHONE,
      isVerified: true,
    },
  ]);
  expect(db.rows.map((row) => getRounds(row.passwordHash))).toEqual([12, 12]);
  await expect(
    compare(env.DEV_SEED_CUSTOMER_PASSWORD, db.rows[0].passwordHash),
  ).resolves.toBe(true);
  await expect(
    compare(env.DEV_SEED_ADMIN_PASSWORD, db.rows[1].passwordHash),
  ).resolves.toBe(true);

  await expect(seedDevelopmentAccounts(env)).resolves.toBe(0);
  expect(db.insert).toHaveBeenCalledTimes(1);
  expect(db.destroy).toHaveBeenCalledTimes(2);
});

it.each([
  ['role', { role: UserRole.CUSTOMER }],
  ['verification', { isVerified: false }],
  ['phone', { phone: '+12025550103' }],
  ['email', { email: 'another.admin@example.test' }],
  ['name', { fullName: 'Another Admin' }],
  ['password', {}],
] satisfies [string, Partial<AccountRow>][])(
  'refuses a conflicting existing admin (%s) before inserting either account',
  async (kind, changes) => {
    const env = seedEnv();
    const existing = {
      fullName: env.DEV_SEED_ADMIN_FULL_NAME,
      email: ` ${env.DEV_SEED_ADMIN_EMAIL.toUpperCase()} `,
      phone: env.DEV_SEED_ADMIN_PHONE,
      role: UserRole.ADMIN,
      isVerified: true,
      passwordHash: await hashUserPassword(
        kind === 'password' ? password() : env.DEV_SEED_ADMIN_PASSWORD,
      ),
      ...changes,
    };
    const db = mockDatabase([existing]);

    await expect(seedDevelopmentAccounts(env)).rejects.toThrow(
      'Existing account data conflicts with DEV_SEED_ADMIN settings.',
    );
    expect(db.insert).not.toHaveBeenCalled();
    expect(db.rows).toEqual([existing]);
    expect(db.destroy).toHaveBeenCalledOnce();
  },
);

it.each([
  [{ NODE_ENV: 'production' }, 'NODE_ENV=development'],
  [{ NODE_ENV: undefined }, 'NODE_ENV=development'],
  [{ PRINT_IT_DEV_SEED: undefined }, 'PRINT_IT_DEV_SEED=1'],
  [{ DB_HOST: 'db.example.test' }, 'DB_HOST=127.0.0.1 or ::1'],
  [{ DB_NAME: 'print_it_db' }, 'DB_NAME=print_it_dev'],
  [{ DB_NAME: undefined }, 'DB_NAME=print_it_dev'],
  [{ DB_PORT: '0' }, 'valid PostgreSQL port'],
  [{ DB_PASSWORD: undefined }, 'DB_PASSWORD'],
  [{ DEV_SEED_CUSTOMER_PASSWORD: undefined }, 'DEV_SEED_CUSTOMER_PASSWORD'],
  [{ DEV_SEED_ADMIN_EMAIL: undefined }, 'DEV_SEED_ADMIN_EMAIL'],
  [{ DEV_SEED_ADMIN_PHONE: '+12025550101' }, 'distinct emails and phones'],
  [
    { DEV_SEED_ADMIN_EMAIL: ' SEED.CUSTOMER@example.test ' },
    'distinct emails and phones',
  ],
] satisfies [NodeJS.ProcessEnv, string][])(
  'refuses invalid seed configuration (%j) before connecting',
  async (overrides, expected) => {
    const db = mockDatabase();

    await expect(
      seedDevelopmentAccounts({ ...seedEnv(), ...overrides }),
    ).rejects.toThrow(expected);
    expect(db.initialize).not.toHaveBeenCalled();
    expect(db.transaction).not.toHaveBeenCalled();
  },
);

it.each([
  { description: 'wrong database', rows: [{ database_name: 'print_it_db' }] },
  { description: 'missing database name', rows: [] },
])('refuses a connection reporting $description', async ({ rows }) => {
  const db = mockDatabase();
  db.manager.query.mockResolvedValueOnce(rows);

  await expect(seedDevelopmentAccounts(seedEnv())).rejects.toThrow(
    'Development seed requires a connection to PostgreSQL database print_it_dev.',
  );
  expect(db.manager.query).toHaveBeenCalledExactlyOnceWith(
    'SELECT current_database() AS database_name',
  );
  expect(db.manager.getRepository).not.toHaveBeenCalled();
  expect(db.insert).not.toHaveBeenCalled();
  expect(db.destroy).toHaveBeenCalledOnce();
});
