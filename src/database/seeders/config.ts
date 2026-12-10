import { parseArgs } from 'node:util';
import type { DataSourceOptions } from 'typeorm';
import { sypAmountPattern } from '../../common/syp-money.js';

export class SeedRefusal extends Error {}

const profiles = {
  demo: { customers: 24, products: 100, orders: 84, requests: 40 },
  small: { customers: 100, products: 100, orders: 500, requests: 120 },
  medium: { customers: 2_000, products: 250, orders: 10_000, requests: 1_000 },
  large: {
    customers: 20_000,
    products: 1_000,
    orders: 100_000,
    requests: 10_000,
  },
  stress: {
    customers: 100_000,
    products: 5_000,
    orders: 1_000_000,
    requests: 50_000,
  },
} as const;

type Profile = keyof typeof profiles;
type Counts = Record<keyof (typeof profiles)['demo'], number>;
const limits: Counts = {
  customers: 1_000_000,
  products: 100_000,
  orders: 2_000_000,
  requests: 500_000,
};
const minimums: Counts = { customers: 1, products: 1, orders: 0, requests: 0 };

export const usage = `Usage: npm run seed:db -- [--profile demo|small|medium|large|stress]
  [--customers N] [--products N] [--orders N] [--requests N]
  [--seed N] [--batch-size N] [--dry-run | --apply --confirm-db NAME]

Defaults to a read-only demo preview. --orders counts catalog orders.
Accepted quotes add custom orders. See docs/database-seeding.md.`;

export function isLoopback(address: string | null): boolean {
  return address === '127.0.0.1' || address === '::1';
}

function integer(
  value: string,
  name: string,
  min: number,
  max: number,
): number {
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    throw new SeedRefusal(`${name} must be an integer from ${min} to ${max}.`);
  }
  return Number(value);
}

function email(env: NodeJS.ProcessEnv, role: 'CUSTOMER' | 'ADMIN'): string {
  const key = `DEV_SEED_${role}_EMAIL`;
  const value = env[key]?.trim().toLowerCase();
  if (
    !value ||
    value.length > 255 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ||
    value.endsWith('@print-it.invalid')
  ) {
    throw new SeedRefusal(`Configure a valid ${key} for a local demo account.`);
  }
  return value;
}

export interface SeedConfig {
  profile: Profile;
  counts: Counts;
  seed: number;
  batchSize: number;
  apply: boolean;
  database: string;
  postgres: Extract<DataSourceOptions, { type: 'postgres' }>;
  emails: { CUSTOMER: string; ADMIN: string };
  shippingFee: string;
}

export function parseSeedConfig(
  args: string[],
  env: NodeJS.ProcessEnv,
): SeedConfig | null {
  let values;
  try {
    ({ values } = parseArgs({
      args,
      options: {
        help: { type: 'boolean' },
        profile: { type: 'string' },
        customers: { type: 'string' },
        products: { type: 'string' },
        orders: { type: 'string' },
        requests: { type: 'string' },
        seed: { type: 'string' },
        'batch-size': { type: 'string' },
        'dry-run': { type: 'boolean' },
        apply: { type: 'boolean' },
        'confirm-db': { type: 'string' },
      },
    }));
  } catch {
    throw new SeedRefusal(
      'Invalid seed arguments. Run npm run seed:db -- --help.',
    );
  }
  if (values.help) return null;
  if (
    Object.keys(env).some((key) => /^RENDER(?:_|$)/i.test(key)) ||
    env.NODE_ENV !== 'development'
  ) {
    throw new SeedRefusal(
      'Database seeding requires NODE_ENV=development outside Render.',
    );
  }
  if ((env.STORAGE_DRIVER ?? 'local') !== 'local') {
    throw new SeedRefusal('Database seeding requires STORAGE_DRIVER=local.');
  }
  const host = env.DB_HOST;
  if (!host || (!isLoopback(host) && !host.startsWith('/'))) {
    throw new SeedRefusal(
      'Set DB_HOST to 127.0.0.1, ::1, or a local PostgreSQL socket directory.',
    );
  }
  if (env.PGOPTIONS) throw new SeedRefusal('Unset PGOPTIONS before seeding.');
  const database = env.DB_NAME ?? '';
  const benchmark = /^print_it_bench(?:_[a-z0-9]+)*$/.test(database);
  if (
    database.length > 63 ||
    (!benchmark &&
      !/^(?:print_it_dev|print_it_db|print_it_seed_test(?:_[a-z0-9]+)*)$/.test(
        database,
      ))
  ) {
    throw new SeedRefusal(
      'Use print_it_dev, print_it_db, print_it_seed_test*, or print_it_bench*.',
    );
  }
  if (
    (values.apply && values['dry-run']) ||
    (values.apply
      ? values['confirm-db'] !== database
      : values['confirm-db'] !== undefined)
  ) {
    throw new SeedRefusal(
      'Writes require --apply --confirm-db with the exact DB_NAME.',
    );
  }
  const name = values.profile ?? 'demo';
  if (!Object.hasOwn(profiles, name))
    throw new SeedRefusal('Unknown seed profile.');
  const profile = name as Profile;
  const counts: Counts = { ...profiles[profile] };
  const countKeys = Object.keys(counts) as (keyof Counts)[];
  for (const key of countKeys) {
    const value = values[key];
    if (value !== undefined)
      counts[key] = integer(value, key, minimums[key], limits[key]);
  }
  if (
    !benchmark &&
    (profile === 'large' ||
      profile === 'stress' ||
      countKeys.some((key) => counts[key] > profiles.medium[key]))
  ) {
    throw new SeedRefusal(
      'Large, stress, and counts above medium require a disposable print_it_bench* database.',
    );
  }
  const emails = {
    CUSTOMER: email(env, 'CUSTOMER'),
    ADMIN: email(env, 'ADMIN'),
  };
  if (emails.CUSTOMER === emails.ADMIN)
    throw new SeedRefusal('Configure distinct demo account emails.');
  const shippingFee = env.SHIPPING_FEE_SYP ?? '5000.00';
  if (
    !sypAmountPattern.test(shippingFee) ||
    BigInt(shippingFee.replace('.', '')) > 999_000_000_000n
  ) {
    throw new SeedRefusal(
      'Set SHIPPING_FEE_SYP to a valid amount with room for order subtotals.',
    );
  }
  if (!env.DB_USERNAME || env.DB_PASSWORD === undefined) {
    throw new SeedRefusal(
      'Set DB_USERNAME and DB_PASSWORD for the local database.',
    );
  }
  return {
    profile,
    counts,
    database,
    emails,
    shippingFee,
    seed: integer(values.seed ?? '42', 'seed', 0, 4_294_967_295),
    batchSize: integer(values['batch-size'] ?? '250', 'batch-size', 1, 1000),
    apply: values.apply ?? false,
    postgres: {
      type: 'postgres',
      host,
      database,
      port: integer(env.DB_PORT ?? '5432', 'DB_PORT', 1, 65_535),
      username: env.DB_USERNAME,
      password: env.DB_PASSWORD,
      ssl: false,
      connectTimeoutMS: 5000,
      logging: false,
      synchronize: false,
      installExtensions: false,
      migrationsRun: false,
    },
  };
}
