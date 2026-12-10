import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createClient } from 'redis';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { Product } from '../src/products/entities/product.entity.js';
import { User } from '../src/users/user.entity.js';
import {
  createAuthFixtures,
  createPostgresHarness,
} from './support/postgres-harness.js';

const portText = process.env.PRINT_IT_ANALYTICS_E2E_REDIS_PORT;
const overviewPath = '/api/v1/admin/analytics/overview';
const range = { from: '2025-01-31', to: '2025-02-02' };
const cacheKeyPattern = 'print_it:admin_analytics:overview:v1:*';

function connectRedis(port: number) {
  return createClient({
    socket: { host: '127.0.0.1', port, reconnectStrategy: false },
  }).connect();
}

describe.runIf(portText !== undefined)(
  'admin analytics cache with PostgreSQL and Redis',
  () => {
    let harness: ReturnType<typeof createPostgresHarness> | undefined;
    let redis: Awaited<ReturnType<typeof connectRedis>> | undefined;

    async function start(
      enabled = true,
      ttlSeconds = 15,
      cachePort = Number(portText),
    ) {
      const port = Number(portText);
      if (!portText || !/^\d+$/.test(portText) || port < 1 || port > 65_535) {
        throw new Error(
          'Set PRINT_IT_ANALYTICS_E2E_REDIS_PORT to the dedicated disposable Redis port',
        );
      }

      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv('METRICS_ENABLED', 'true');
      vi.stubEnv('METRICS_TOKEN', '');
      vi.stubEnv('RENDER', '');
      harness = createPostgresHarness({
        analyticsCache: { redisPort: cachePort, enabled, ttlSeconds },
      });
      const app = await harness.start();
      const auth = await createAuthFixtures(app);
      const user = await auth.seedUser(UserRole.ADMIN);
      const admin = await auth.signIn(user);
      const dataSource = app.get(DataSource);

      return {
        app,
        auth,
        user,
        users: dataSource.getRepository(User),
        addProduct: () =>
          dataSource.getRepository(Product).save({
            title: 'Analytics cache fixture',
            description: 'Analytics cache fixture',
          }),
        overview: (query = {}) =>
          admin.agent
            .get(overviewPath)
            .query({ ...range, ...query })
            .timeout({ deadline: 1200 })
            .expect('Cache-Control', 'private, no-store'),
      };
    }

    async function redisClient() {
      redis ??= await connectRedis(Number(portText));
      return redis;
    }

    async function analyticsKeys(
      client: Awaited<ReturnType<typeof redisClient>>,
    ) {
      const keys: string[] = [];
      for await (const batch of client.scanIterator({
        MATCH: cacheKeyPattern,
      })) {
        keys.push(...batch);
      }
      return keys;
    }

    async function metrics(app: INestApplication) {
      const response = await request(app.getHttpServer())
        .get('/metrics')
        .expect(200);
      return response.text;
    }

    afterEach(async () => {
      try {
        await harness?.stop();
      } finally {
        harness = undefined;
        redis?.destroy();
        redis = undefined;
      }
    });

    it('returns byte-identical snapshots for normalized queries and checks authorization before hits', async () => {
      const { app, auth, user, users, addProduct, overview } = await start();
      const first = await overview().expect(200);
      expect(first.body.payments.averagePaidOrderValue).toBeNull();
      expect(first.body.costs.estimatedGrossProfit).toBeNull();
      expect(first.body.sales.merchandiseSubtotal).toBe('0.00');
      expect(first.body.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
      await addProduct();

      const hit = await overview({
        groupBy: 'day',
        lowStockThreshold: '0005',
      }).expect(200);
      expect(hit.text).toBe(first.text);
      await overview({ invalid: 'private-filter-value' }).expect(400);

      await auth
        .client()
        .get(overviewPath)
        .query(range)
        .expect('Cache-Control', 'private, no-store')
        .expect(401);
      const customer = await auth.signIn(await auth.seedUser());
      await customer.agent.get(overviewPath).query(range).expect(403);
      await users.update(user.id, { isVerified: false });
      await overview().expect(403);
      await users.update(user.id, {
        isVerified: true,
        role: UserRole.CUSTOMER,
      });
      await overview().expect(403);

      const exposition = await metrics(app);
      expect(exposition).toContain(
        'print_it_analytics_cache_total{outcome="hit"} 1',
      );
      expect(exposition).toContain(
        'print_it_analytics_cache_total{outcome="miss"} 1',
      );
      expect(exposition).toContain(
        'print_it_analytics_cache_total{outcome="error"} 0',
      );
      expect(exposition).toContain(
        'print_it_analytics_sql_duration_seconds_count 1',
      );
      expect(exposition).toContain(
        'print_it_http_request_duration_seconds_count{method="GET",route="/api/v1/admin/analytics/overview",status_code="200"} 2',
      );
      expect(exposition).not.toContain('private-filter-value');
      expect(exposition).not.toContain(user.id);
    }, 45_000);

    it('isolates every filter, the database scope, and other Redis namespaces', async () => {
      const client = await redisClient();
      const previousKeys = new Set(await analyticsKeys(client));
      const suffix = randomUUID();
      const sessionKey = `sess:analytics-fixture:${suffix}`;
      const queueKey = `bull:analytics-fixture:${suffix}`;
      await client.set(sessionKey, 'session-fixture', {
        expiration: { type: 'EX', value: 60 },
      });
      await client.set(queueKey, 'queue-fixture', {
        expiration: { type: 'EX', value: 60 },
      });

      const first = await start();
      await first.addProduct();
      expect(
        (await first.overview().expect(200)).body.overview.productCount,
      ).toBe(1);
      for (const [field, value] of Object.entries({
        from: '2025-02-01',
        to: '2025-02-03',
        groupBy: 'month',
        lowStockThreshold: 0,
      })) {
        const { body } = await first.overview({ [field]: value }).expect(200);
        expect(body.range[field]).toBe(value);
      }
      await harness?.stop();
      harness = undefined;

      const second = await start();
      expect(
        (await second.overview().expect(200)).body.overview.productCount,
      ).toBe(0);
      const addedKeys = (await analyticsKeys(client)).filter(
        (key) => !previousKeys.has(key),
      );
      expect(addedKeys).toHaveLength(6);
      expect(await client.get(sessionKey)).toBe('session-fixture');
      expect(await client.get(queueKey)).toBe('queue-fixture');
    }, 45_000);

    it('reads PostgreSQL on each request when caching is disabled', async () => {
      const { app, addProduct, overview } = await start(false);
      expect((await overview().expect(200)).body.overview.productCount).toBe(0);
      await addProduct();
      expect((await overview().expect(200)).body.overview.productCount).toBe(1);
      const exposition = await metrics(app);
      for (const outcome of ['hit', 'miss', 'error']) {
        expect(exposition).toContain(
          `print_it_analytics_cache_total{outcome="${outcome}"} 0`,
        );
      }
      expect(exposition).toContain(
        'print_it_analytics_sql_duration_seconds_count 2',
      );
    }, 45_000);

    it('serves a fresh database snapshot after Redis expires the entry', async () => {
      const { addProduct, overview } = await start(true, 1);
      const first = await overview().expect(200);
      await addProduct();
      expect((await overview().expect(200)).text).toBe(first.text);
      await expect
        .poll(
          async () => {
            const { body } = await overview().expect(200);
            return body.overview.productCount;
          },
          { timeout: 3000, interval: 200 },
        )
        .toBe(1);
    }, 45_000);

    it('falls back within its deadline when Redis stalls on reads or writes and recovers', async () => {
      const client = await redisClient();
      const { app, addProduct, overview } = await start();
      await overview().expect(200);
      await addProduct();

      // Pause only the dedicated test Redis, keeping the TCP connection open.
      await client.sendCommand(['CLIENT', 'PAUSE', '2500', 'ALL']);
      try {
        const { body } = await overview().expect(200);
        expect(body.overview.productCount).toBe(1);
      } finally {
        await client.sendCommand(['CLIENT', 'UNPAUSE']);
      }

      await client.sendCommand(['CLIENT', 'PAUSE', '2500', 'WRITE']);
      try {
        const { body } = await overview({ groupBy: 'month' }).expect(200);
        expect(body.overview.productCount).toBe(1);
      } finally {
        await client.sendCommand(['CLIENT', 'UNPAUSE']);
      }

      const original = await overview().expect(200);
      expect(original.body.overview.productCount).toBe(0);
      const exposition = await metrics(app);
      expect(exposition).toContain(
        'print_it_analytics_cache_total{outcome="hit"} 1',
      );
      expect(exposition).toContain(
        'print_it_analytics_cache_total{outcome="miss"} 2',
      );
      expect(exposition).toContain(
        'print_it_analytics_cache_total{outcome="error"} 2',
      );
      expect(exposition).toContain(
        'print_it_analytics_sql_duration_seconds_count 3',
      );
    }, 45_000);

    it('starts and serves PostgreSQL reads when the cache connection cannot open', async () => {
      const disconnected = createServer((socket) => socket.destroy());
      disconnected.listen(0, '127.0.0.1');
      try {
        await once(disconnected, 'listening');
        const address = disconnected.address();
        if (!address || typeof address === 'string') {
          throw new Error('Expected the disposable TCP listener address');
        }
        const { app, overview } = await start(true, 15, address.port);
        await overview().expect(200);
        const exposition = await metrics(app);
        expect(exposition).toContain(
          'print_it_analytics_cache_total{outcome="error"} 1',
        );
        expect(exposition).toContain(
          'print_it_analytics_sql_duration_seconds_count 1',
        );
      } finally {
        await new Promise<void>((resolve) =>
          disconnected.close(() => resolve()),
        );
      }
    }, 45_000);
  },
);
