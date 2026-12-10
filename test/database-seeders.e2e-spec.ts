import 'reflect-metadata';
import {
  mkdtemp,
  readdir,
  rm,
  symlink,
  unlink,
  writeFile,
} from 'node:fs/promises';
import type { INestApplication } from '@nestjs/common';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DataSource } from 'typeorm';
import { expect, it } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { parseSeedConfig } from '../src/database/seeders/config.js';
import { seedId } from '../src/database/seeders/records.js';
import { seedDatabase } from '../src/database/seeders/seed-database.js';
import {
  createAuthFixtures,
  createPostgresHarness,
} from './support/postgres-harness.js';

it('seeds and verifies the demo graph, local media, and API responses in disposable PostgreSQL', async () => {
  const root = await mkdtemp(join(tmpdir(), 'print-it-seed-media-'));
  const images = join(root, '.product-image-uploads');
  const attachments = join(root, '.custom-request-uploads');
  const harness = createPostgresHarness({
    databasePrefix: 'print_it_seed_test',
    productImageDirectory: images,
    attachmentDirectory: attachments,
    mockPayments: true,
  });
  try {
    const app = await harness.start();
    const db = app.get(DataSource);
    const auth = await createAuthFixtures(app);
    const demo = await auth.seedUser(UserRole.CUSTOMER);
    const admin = await auth.seedUser(UserRole.ADMIN);
    const database = process.env.DB_NAME!;
    const env = {
      ...process.env,
      NODE_ENV: 'development',
      DEV_SEED_CUSTOMER_EMAIL: demo.email,
      DEV_SEED_ADMIN_EMAIL: admin.email,
    };
    const parse = (args: string[]) => parseSeedConfig(args, env)!;
    const apply = parse([
      '--apply',
      '--confirm-db',
      database,
      '--batch-size',
      '7',
    ]);
    const preservedUsers =
      'SELECT id, email, phone, full_name, role, created_at, updated_at FROM users WHERE id = ANY($1::uuid[]) ORDER BY id';
    const originalAccounts: unknown = await db.query(preservedUsers, [
      [demo.id, admin.id],
    ]);

    // An API-style category and a colliding seed slug verify natural key ownership.
    await db.query(
      "INSERT INTO categories (name, slug) VALUES ('Existing catalog', 'desk-accessories'), ('Unrelated', 'db-v2-desk-accessories')",
    );
    const plan = await seedDatabase(parse([]), env, root);
    expect(plan).toMatchObject({
      mode: 'plan',
      totals: {
        users: 24,
        products: 100,
        product_variants: 162,
        custom_requests: 40,
      },
    });
    expect(await readdir(root)).toEqual([]);
    await expect(
      seedDatabase(
        { ...apply, database: 'print_it_seed_test_other' },
        env,
        root,
      ),
    ).rejects.toThrow('connected database');
    await symlink(root, images);
    await expect(seedDatabase(apply, env, root)).rejects.toThrow(
      'real local directories',
    );
    await unlink(images);
    await expect(seedDatabase(apply, env, root)).rejects.toThrow(
      'collides in categories',
    );
    await expect(
      db.query('SELECT count(*)::int AS count FROM products'),
    ).resolves.toEqual([{ count: 0 }]);
    expect(await readdir(root)).toEqual([]);
    await db.query(
      "DELETE FROM categories WHERE slug = 'db-v2-desk-accessories'",
    );

    const result = await seedDatabase(apply, env, root);
    expect(result).toMatchObject({
      mode: 'insert',
      totals: plan.totals,
      demoAccountsToCreate: 0,
      media: {
        products: { available: 100, created: 100 },
        attachments: { available: 40, created: 40 },
      },
    });
    expect((await readdir(images)).length).toBe(100);
    expect((await readdir(attachments)).length).toBe(40);
    await expect(
      db.query(`SELECT fulfillment_mode, count(*)::int AS count
      FROM product_variants GROUP BY fulfillment_mode`),
    ).resolves.toEqual([{ fulfillment_mode: 'IN_STOCK', count: 162 }]);
    for (const [table, count] of Object.entries(result.totals)) {
      const unrelated = table === 'users' ? 2 : table === 'categories' ? 1 : 0;
      await expect(
        db.query(`SELECT count(*)::int AS count FROM ${table}`),
      ).resolves.toEqual([{ count: count + unrelated }]);
    }
    await expect(
      db.query(preservedUsers, [[demo.id, admin.id]]),
    ).resolves.toEqual(originalAccounts);
    await expect(
      db.query(`SELECT (SELECT count(*)::int FROM notification_email_outbox) AS outbox,
      (SELECT count(*)::int FROM users WHERE otp_hash IS NOT NULL OR otp_expires_at IS NOT NULL) AS otp`),
    ).resolves.toEqual([{ outbox: 0, otp: 0 }]);
    const coverage = await db.query<
      {
        order_statuses: number;
        request_statuses: number;
        quote_statuses: number;
        payment_statuses: number;
        notification_types: number;
        stocked: number;
        depleted: number;
        low_stock: number;
        missing: number;
        history: boolean;
      }[]
    >(`SELECT (SELECT count(DISTINCT status)::int FROM orders) AS order_statuses,
      (SELECT count(DISTINCT status)::int FROM custom_requests) AS request_statuses,
      (SELECT count(DISTINCT status)::int FROM quotes) AS quote_statuses,
      (SELECT count(DISTINCT status)::int FROM payment_attempts) AS payment_statuses,
      (SELECT count(DISTINCT type)::int FROM notifications) AS notification_types,
      (SELECT count(*)::int FROM product_variants WHERE stock_quantity > 1) AS stocked,
      (SELECT count(*)::int FROM product_variants WHERE stock_quantity = 0 AND fulfillment_mode = 'IN_STOCK') AS depleted,
      (SELECT count(*)::int FROM product_variants WHERE stock_quantity = 1) AS low_stock,
      (SELECT count(*)::int FROM order_items WHERE estimated_cost IS NULL) AS missing,
      (SELECT max(created_at) - min(created_at) > interval '300 days' FROM orders) AS history`);
    expect(coverage[0]).toMatchObject({
      order_statuses: 7,
      request_statuses: 5,
      quote_statuses: 4,
      payment_statuses: 2,
      notification_types: 14,
      history: true,
    });
    for (const count of [
      coverage[0].stocked,
      coverage[0].depleted,
      coverage[0].low_stock,
      coverage[0].missing,
    ])
      expect(count).toBeGreaterThan(0);
    const paid = seedId(database, 'order', 'catalog/1');
    await expect(
      db.query('UPDATE orders SET total = 0 WHERE id = $1', [paid]),
    ).rejects.toMatchObject({ driverError: { constraint: 'order_math_ck' } });
    await expect(
      db.query(
        `INSERT INTO payment_attempts (order_id,status,amount,currency,idempotency_key)
      SELECT id,'SUCCEEDED',total,currency,'duplicate' FROM orders WHERE id = $1`,
        [paid],
      ),
    ).rejects.toMatchObject({
      driverError: { constraint: 'one_successful_payment_per_order' },
    });

    const [image] = await db.query<{ storage_key: string }[]>(
      'SELECT storage_key FROM product_images WHERE product_id = $1',
      [seedId(database, 'product', 0)],
    );
    const imagePath = join(images, image.storage_key);
    await unlink(imagePath);
    const rerun = await seedDatabase({ ...apply, batchSize: 31 }, env, root);
    expect(rerun).toMatchObject({
      mode: 'verify',
      totals: result.totals,
      media: {
        products: { available: 100, created: 1 },
        attachments: { created: 0 },
      },
    });
    await unlink(imagePath);
    await writeFile(imagePath, 'unrelated bytes', { flag: 'wx' });
    await expect(seedDatabase(apply, env, root)).rejects.toThrow(
      'different file contents',
    );
    await unlink(imagePath);
    await seedDatabase(apply, env, root);
    await expect(
      seedDatabase({ ...apply, seed: 43 }, env, root),
    ).rejects.toThrow('different seed');

    const publicClient = auth.client();
    const productId = seedId(database, 'product', 0);
    await publicClient
      .get(`/api/v1/products/${productId}`)
      .expect(200)
      .expect((response) => {
        expect(response.body.title).toBe('حامل هاتف مكتبي');
      });
    await publicClient
      .get(`/media/${image.storage_key}`)
      .expect('Content-Type', /image\/webp/)
      .expect(200);
    const { agent, token } = await auth.signIn(demo);
    await agent
      .get('/api/v1/favorites')
      .expect(200)
      .expect((response) => {
        expect(response.body.pagination.total).toBeGreaterThan(0);
      });
    await agent
      .get('/api/v1/notifications/unread-count')
      .expect(200)
      .expect((response) => {
        expect(
          Object.values(response.body).some(
            (value) => typeof value === 'number' && value > 0,
          ),
        ).toBe(true);
      });
    await agent
      .get(`/api/v1/orders/${paid}`)
      .expect(200)
      .expect((response) => expect(response.body.status).toBe('CONFIRMED'));
    await agent
      .get(`/api/v1/orders/${paid}/payment-attempts`)
      .expect(200)
      .expect((response) => {
        expect(response.body.data).toMatchObject([
          {
            status: 'SUCCEEDED',
            amount: expect.stringMatching(/^\d+\.\d{2}$/),
          },
          { status: 'FAILED', failureReason: 'SIMULATED_FAILURE' },
        ]);
      });
    const successfulAttempt = seedId(
      database,
      'payment',
      'catalog/1/SUCCEEDED',
    );
    await agent
      .post(`/api/v1/orders/${paid}/payment-attempts`)
      .set('X-CSRF-Token', token)
      .set('Idempotency-Key', `db-seed:${successfulAttempt}`)
      .send({ testScenario: 'SUCCESS' })
      .expect(200)
      .expect((response) =>
        expect(response.body.attempt.id).toBe(successfulAttempt),
      );
    const requestId = seedId(database, 'request', 7);
    const detail = await agent
      .get(`/api/v1/custom-requests/${requestId}`)
      .expect(200);
    expect(detail.body).toMatchObject({
      status: 'QUOTED',
      quoteId: seedId(database, 'quote', 7),
    });
    await agent
      .get(detail.body.attachments[0].contentUrl as string)
      .expect('Content-Type', /image\/webp/)
      .expect(200);
    await agent
      .get(`/api/v1/custom-requests/${requestId}/messages`)
      .expect(200)
      .expect((response) => {
        expect(response.body.data).toMatchObject([
          { senderRole: 'ADMIN' },
          { senderRole: 'CUSTOMER' },
        ]);
      });
    await agent
      .get(`/api/v1/quotes/${detail.body.quoteId}`)
      .expect(200)
      .expect((response) => expect(response.body.status).toBe('ACCEPTED'));
    await agent
      .get(`/api/v1/orders/${seedId(database, 'order', 'custom/7')}`)
      .expect(200)
      .expect((response) => {
        expect(response.body).toMatchObject({
          source: 'CUSTOM',
          items: [
            {
              fulfillmentMode: 'MADE_TO_ORDER',
              productVariantId: null,
              quoteId: detail.body.quoteId,
              estimatedProductionDays: 4,
            },
          ],
        });
      });
    await publicClient
      .get(detail.body.attachments[0].contentUrl as string)
      .expect(401);
    await db.query('UPDATE products SET title = $1 WHERE id = $2', [
      'Local edit',
      productId,
    ]);
    await expect(seedDatabase(apply, env, root)).rejects.toThrow(
      'differ from the original dataset',
    );
    await expect(
      db.query('SELECT title FROM products WHERE id = $1', [productId]),
    ).resolves.toEqual([{ title: 'Local edit' }]);
  } finally {
    await cleanup(harness, root);
  }
}, 90_000);

it('supports explicitly sized benchmark runs and creates missing demo accounts only once', async () => {
  const harness = createPostgresHarness({ databasePrefix: 'print_it_bench' });
  const root = await mkdtemp(join(tmpdir(), 'print-it-seed-bench-media-'));
  try {
    const app: INestApplication = await harness.start();
    const password = `A1!${crypto.randomUUID()}`;
    const env = {
      ...process.env,
      NODE_ENV: 'development',
      DEV_SEED_CUSTOMER_EMAIL: 'benchmark-customer@example.test',
      DEV_SEED_CUSTOMER_FULL_NAME: 'Benchmark Customer',
      DEV_SEED_CUSTOMER_PHONE: '0001000011',
      DEV_SEED_CUSTOMER_PASSWORD: password,
      DEV_SEED_ADMIN_EMAIL: 'benchmark-admin@example.test',
      DEV_SEED_ADMIN_FULL_NAME: 'Benchmark Admin',
      DEV_SEED_ADMIN_PHONE: '0001000022',
      DEV_SEED_ADMIN_PASSWORD: password,
    };
    const config = parseSeedConfig(
      [
        '--profile',
        'stress',
        '--customers',
        '3',
        '--products',
        '2',
        '--requests',
        '0',
        '--orders',
        '9',
        '--apply',
        '--confirm-db',
        process.env.DB_NAME!,
      ],
      env,
    )!;
    await expect(seedDatabase(config, env, root)).resolves.toMatchObject({
      mode: 'insert',
      demoAccountsToCreate: 2,
      totals: { users: 3, products: 2, orders: 9 },
    });
    await expect(seedDatabase(config, env, root)).resolves.toMatchObject({
      mode: 'verify',
      demoAccountsToCreate: 0,
    });
    await expect(
      app
        .get(DataSource)
        .query('SELECT count(*)::int AS count FROM users WHERE is_verified'),
    ).resolves.toEqual([{ count: 5 }]);
  } finally {
    await cleanup(harness, root);
  }
}, 45_000);

async function cleanup(
  harness: ReturnType<typeof createPostgresHarness>,
  root: string,
) {
  try {
    await harness.stop();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
