import { describe, expect, it } from 'vitest';
import { parseSeedConfig } from './config.js';

const env = {
  NODE_ENV: 'development',
  STORAGE_DRIVER: 'local',
  DB_HOST: '127.0.0.1',
  DB_NAME: 'print_it_dev',
  DB_USERNAME: 'local',
  DB_PASSWORD: '',
  DEV_SEED_CUSTOMER_EMAIL: 'customer@example.test',
  DEV_SEED_ADMIN_EMAIL: 'admin@example.test',
};

describe('database seed CLI gates', () => {
  it('defaults to a deterministic read-only demo plan and allows explicit confirmation', () => {
    expect(parseSeedConfig([], env)).toMatchObject({
      profile: 'demo',
      seed: 42,
      apply: false,
    });
    expect(
      parseSeedConfig(['--apply', '--confirm-db', 'print_it_dev'], env)?.apply,
    ).toBe(true);
    expect(parseSeedConfig(['--help'], {})).toBeNull();
  });

  it.each([
    { NODE_ENV: 'production' },
    { RENDER: 'true' },
    { RENDER_SERVICE_ID: 'present' },
    { STORAGE_DRIVER: 's3' },
    { DB_HOST: 'localhost' },
    { DB_HOST: 'db.example.test' },
    { DB_HOST: '127.0.0.2' },
    { DB_NAME: 'print_it_production' },
    { PGOPTIONS: '-c search_path=elsewhere' },
  ])('refuses unsafe target configuration %j', (overrides) => {
    expect(() => parseSeedConfig([], { ...env, ...overrides })).toThrow();
  });

  it.each(
    [
      ['--apply'],
      ['--confirm-db', 'print_it_dev'],
      ['--apply', '--confirm-db', 'other'],
      ['--dry-run', '--apply', '--confirm-db', 'print_it_dev'],
      ['--profile', 'large'],
      ['--profile', 'stress'],
      ['--orders', '10001'],
      ['--batch-size', '0'],
      ['--customers', '0'],
      ['--seed', '-1'],
      ['--unknown'],
    ].map((args) => [args] as const),
  )('refuses unsafe or invalid flags %j', (args) => {
    expect(() => parseSeedConfig(args, env)).toThrow();
  });

  it('allows benchmark sizes and bounded overrides on dedicated names', () => {
    const benchmark = { ...env, DB_NAME: 'print_it_bench_seeding' };
    expect(
      parseSeedConfig(['--profile', 'stress'], benchmark)?.counts.orders,
    ).toBe(1_000_000);
    expect(
      parseSeedConfig(
        [
          '--profile',
          'large',
          '--orders',
          '11',
          '--requests',
          '0',
          '--batch-size',
          '4',
        ],
        benchmark,
      ),
    ).toMatchObject({
      counts: { orders: 11, requests: 0 },
      batchSize: 4,
      apply: false,
    });
  });
});
