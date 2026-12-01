import { compare } from 'bcrypt';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { DataSource, Raw } from 'typeorm';
import { RegisterDto } from '../authentication/dto/register.dto.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { buildPostgresOptions } from '../config/database.config.js';
import { hashUserPassword } from '../users/user-password.js';
import { User } from '../users/user.entity.js';

export class DevSeedRefusal extends Error {}

const developmentDatabase = 'print_it_dev';

type SeedAccount = RegisterDto & { role: UserRole };

function readAccount(env: NodeJS.ProcessEnv, role: UserRole): SeedAccount {
  const prefix = `DEV_SEED_${role}`;
  const values = {
    fullName: env[`${prefix}_FULL_NAME`]?.trim(),
    email: env[`${prefix}_EMAIL`],
    phone: env[`${prefix}_PHONE`]?.trim(),
    password: env[`${prefix}_PASSWORD`],
  };
  const account = plainToInstance(RegisterDto, values);
  if (validateSync(account).length > 0) {
    throw new DevSeedRefusal(
      `Development seed requires valid ${prefix}_FULL_NAME, ${prefix}_EMAIL, ${prefix}_PHONE and ${prefix}_PASSWORD.`,
    );
  }
  return { ...account, role };
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function seedDevelopmentAccounts(
  env: NodeJS.ProcessEnv,
): Promise<number> {
  if (env.NODE_ENV !== 'development') {
    throw new DevSeedRefusal('Development seed requires NODE_ENV=development.');
  }
  if (env.PRINT_IT_DEV_SEED !== '1') {
    throw new DevSeedRefusal('Development seed requires PRINT_IT_DEV_SEED=1.');
  }

  if (
    env.DB_NAME !== developmentDatabase ||
    (env.DB_HOST !== '127.0.0.1' && env.DB_HOST !== '::1')
  ) {
    throw new DevSeedRefusal(
      `Development seed requires DB_NAME=${developmentDatabase} and DB_HOST=127.0.0.1 or ::1.`,
    );
  }
  const options = buildPostgresOptions({
    get<T>(key: string, defaultValue?: T) {
      return (env[key] as T | undefined) || defaultValue;
    },
    getOrThrow<T>(key: string) {
      const value = env[key];
      if (!value) {
        throw new DevSeedRefusal(`Development seed requires ${key}.`);
      }
      return value as T;
    },
  });
  if (
    options.type !== 'postgres' ||
    options.port === undefined ||
    !Number.isInteger(options.port) ||
    options.port < 1 ||
    options.port > 65535
  ) {
    throw new DevSeedRefusal(
      'Development seed requires a valid PostgreSQL port.',
    );
  }

  const customer = readAccount(env, UserRole.CUSTOMER);
  const admin = readAccount(env, UserRole.ADMIN);
  if (
    normalizeEmail(customer.email) === normalizeEmail(admin.email) ||
    customer.phone === admin.phone
  ) {
    throw new DevSeedRefusal(
      'Seed accounts require distinct emails and phones.',
    );
  }

  const dataSource = new DataSource({
    ...options,
    entities: [User],
    installExtensions: false,
    logging: false,
    migrationsRun: false,
  });
  await dataSource.initialize();
  try {
    return await dataSource.transaction('READ COMMITTED', async (manager) => {
      const [connectedDatabase] = await manager.query<
        { database_name: string }[]
      >('SELECT current_database() AS database_name');
      if (connectedDatabase?.database_name !== developmentDatabase) {
        throw new DevSeedRefusal(
          `Development seed requires a connection to PostgreSQL database ${developmentDatabase}.`,
        );
      }

      // Check and insert against a stable users table, including during registration.
      await manager.query("SET LOCAL lock_timeout = '5s'");
      await manager.query('LOCK TABLE "users" IN SHARE ROW EXCLUSIVE MODE');
      const users = manager.getRepository(User);
      const missing: SeedAccount[] = [];
      for (const account of [customer, admin]) {
        const { role, fullName, email, phone, password } = account;
        const matches = await users
          .createQueryBuilder('user')
          .addSelect('user.passwordHash')
          .where([
            {
              email: Raw(
                (column) => `lower(btrim(${column})) = lower(btrim(:email))`,
                { email },
              ),
            },
            { phone },
          ])
          .getMany();
        if (matches.length === 0) {
          missing.push(account);
          continue;
        }
        const [existing] = matches;
        if (
          matches.length !== 1 ||
          normalizeEmail(existing.email) !== normalizeEmail(email) ||
          existing.phone !== phone ||
          existing.fullName !== fullName ||
          existing.role !== role ||
          !existing.isVerified ||
          !(await compare(password, existing.passwordHash))
        ) {
          throw new DevSeedRefusal(
            `Existing account data conflicts with DEV_SEED_${role} settings.`,
          );
        }
      }
      if (missing.length > 0) {
        const rows = await Promise.all(
          missing.map(async ({ password, ...account }) => ({
            ...account,
            passwordHash: await hashUserPassword(password),
            isVerified: true,
          })),
        );
        await users.insert(rows);
      }
      return missing.length;
    });
  } finally {
    await dataSource.destroy();
  }
}
