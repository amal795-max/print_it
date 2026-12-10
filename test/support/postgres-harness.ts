/// <reference types="vite/client" />

import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import request, {
  type Response as HttpResponse,
  type Test as HttpTest,
} from 'supertest';
import { DataSource, type QueryRunner } from 'typeorm';
import { expect, vi } from 'vitest';
import { OtpMailDeliveryService } from '../../src/authentication/otp/otp-mail-delivery.service.js';
import { UserRole } from '../../src/authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../../src/config/session.config.js';
import {
  AttachmentStorage,
  LocalAttachmentStorage,
} from '../../src/custom-requests/attachment-storage.js';
import { configureHttp } from '../../src/http.config.js';
import {
  LocalProductImageStorage,
  ProductImageStorage,
} from '../../src/product-images/product-image.storage.js';
import { RealtimeServer } from '../../src/realtime/realtime.server.js';
import { User } from '../../src/users/user.entity.js';
import { hashUserPassword } from '../../src/users/user-password.js';

const migrations = Object.values(
  import.meta.glob<Record<string, new () => object>>(
    '../../src/database/migrations/*.ts',
    { eager: true },
  ),
).flatMap(Object.values);

export const csrfPath = '/api/v1/auth/csrf-token';
export const loginPath = '/api/v1/auth/login';

export function createPostgresHarness({
  attachmentDirectory,
  productImageDirectory,
  databasePrefix = 'print_it_e2e',
  s3Port,
  mockPayments = false,
  orderNotificationsRedisPort,
  sessionRedisPort,
  analyticsCache,
  sessionMaxAgeMs = 86_400_000,
  realtimeOrigin,
  otpMailDelivery,
}: {
  attachmentDirectory?: string;
  productImageDirectory?: string;
  databasePrefix?: 'print_it_e2e' | 'print_it_seed_test' | 'print_it_bench';
  s3Port?: number;
  mockPayments?: boolean;
  orderNotificationsRedisPort?: number;
  sessionRedisPort?: number;
  analyticsCache?: { redisPort: number; enabled: boolean; ttlSeconds: number };
  sessionMaxAgeMs?: number;
  realtimeOrigin?: string;
  otpMailDelivery?: Pick<OtpMailDeliveryService, 'send'>;
} = {}) {
  let maintenance: DataSource | undefined;
  let database: string | undefined;
  let app: INestApplication | undefined;
  let closeSessions: (() => void) | undefined;

  return {
    async start(httpPort = 0) {
      const portText = process.env.PRINT_IT_E2E_PG_PORT ?? '';
      const port = Number(portText);
      if (!/^\d+$/.test(portText) || port < 1 || port > 65_535) {
        throw new Error(
          'Set PRINT_IT_E2E_PG_PORT to the disposable PostgreSQL service port',
        );
      }

      const postgres = {
        type: 'postgres',
        host: '127.0.0.1',
        port,
        username: 'print_it_e2e',
        password: 'print_it_e2e_local',
        connectTimeoutMS: 5_000,
        installExtensions: false,
        synchronize: false,
      } as const;
      maintenance = await new DataSource({
        ...postgres,
        database: 'print_it_e2e',
      }).initialize();

      const name = `${databasePrefix}_${randomUUID().replaceAll('-', '')}`;
      await maintenance.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
      database = name;

      const migrator = await new DataSource({
        ...postgres,
        database,
        migrations,
      }).initialize();
      try {
        const applied = await migrator.runMigrations();
        expect(applied).toHaveLength(migrations.length);
      } finally {
        await migrator.destroy();
      }

      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv('STORAGE_DRIVER', s3Port === undefined ? 'local' : 's3');
      if (s3Port !== undefined) {
        vi.stubEnv('S3_ENDPOINT', `http://127.0.0.1:${s3Port}/storage/v1/s3`);
        vi.stubEnv('S3_REGION', 'local');
        vi.stubEnv('S3_ACCESS_KEY_ID', 'fixture-access-key');
        vi.stubEnv('S3_SECRET_ACCESS_KEY', 'fixture-secret-key');
        vi.stubEnv('S3_PRODUCTS_BUCKET', 'products');
        vi.stubEnv('S3_ATTACHMENTS_BUCKET', 'custom-requests');
      }
      vi.stubEnv('DB_HOST', postgres.host);
      vi.stubEnv('DB_PORT', portText);
      vi.stubEnv('DB_USERNAME', postgres.username);
      vi.stubEnv('DB_PASSWORD', postgres.password);
      vi.stubEnv('DB_NAME', database);
      vi.stubEnv(
        'SESSION_STORE',
        sessionRedisPort === undefined ? 'memory' : 'redis',
      );
      vi.stubEnv('REDIS_HOST', '127.0.0.1');
      vi.stubEnv(
        'REDIS_PORT',
        (sessionRedisPort ?? analyticsCache?.redisPort)?.toString(),
      );
      vi.stubEnv('REDIS_PASSWORD', undefined);
      vi.stubEnv('ANALYTICS_CACHE_ENABLED', analyticsCache?.enabled.toString());
      vi.stubEnv(
        'ANALYTICS_CACHE_TTL_SECONDS',
        analyticsCache?.ttlSeconds.toString(),
      );
      vi.stubEnv('SESSION_SECRET', randomUUID());
      vi.stubEnv('PASSWORD_RESET_SECRET', undefined);
      vi.stubEnv('SESSION_NAME', 'sid');
      vi.stubEnv('SESSION_MAX_AGE', String(sessionMaxAgeMs));
      vi.stubEnv('REALTIME_ENABLED', String(realtimeOrigin !== undefined));
      vi.stubEnv('REALTIME_ALLOWED_ORIGINS', realtimeOrigin);
      vi.stubEnv('CSRF_DISABLED', 'false');
      vi.stubEnv('SHIPPING_FEE_SYP', '4.75');
      vi.stubEnv('MOCK_PAYMENTS_ENABLED', String(mockPayments));
      vi.stubEnv(
        'ORDER_NOTIFICATIONS_ENABLED',
        String(orderNotificationsRedisPort !== undefined),
      );
      vi.stubEnv('ORDER_NOTIFICATIONS_REDIS_HOST', '127.0.0.1');
      vi.stubEnv(
        'ORDER_NOTIFICATIONS_REDIS_PORT',
        orderNotificationsRedisPort?.toString(),
      );
      vi.stubEnv('PUBLIC_MEDIA_BASE_URL', 'https://catalog.example.test/media');
      vi.stubEnv('MAIL_PROVIDER', 'smtp');
      vi.stubEnv('SMTP_HOST', '127.0.0.1');
      vi.stubEnv('SMTP_PORT', '1');
      vi.stubEnv('SMTP_USER', undefined);
      vi.stubEnv('SMTP_PASS', undefined);

      // Load AppModule only after setting the test configuration.
      const { AppModule } = await import('../../src/app.module.js');
      const builder = Test.createTestingModule({
        imports: [AppModule],
      });
      if (attachmentDirectory) {
        builder
          .overrideProvider(AttachmentStorage)
          .useValue(new LocalAttachmentStorage(attachmentDirectory));
      }
      if (productImageDirectory) {
        builder
          .overrideProvider(ProductImageStorage)
          .useValue(new LocalProductImageStorage(productImageDirectory));
      }
      if (otpMailDelivery) {
        builder
          .overrideProvider(OtpMailDeliveryService)
          .useValue(otpMailDelivery);
      }
      const module = await builder.compile();
      app = module.createNestApplication({ logger: false });
      const config = app.get(ConfigService);
      app.use(helmet());
      const sessionMiddleware = await createSessionMiddleware(
        config,
        (close) => {
          closeSessions = close;
        },
      );
      app.use(sessionMiddleware);
      await configureHttp(app, config.get<string>('FRONTEND_URL'));
      app
        .get(RealtimeServer)
        .attach(app.getHttpServer() as Server, sessionMiddleware);
      await app.listen(httpPort, postgres.host);
      return app;
    },

    async stop() {
      try {
        await app?.close();
      } finally {
        try {
          closeSessions?.();
          if (database) await maintenance?.query(`DROP DATABASE "${database}"`);
        } finally {
          try {
            if (maintenance?.isInitialized) await maintenance.destroy();
          } finally {
            vi.unstubAllEnvs();
          }
        }
      }
    },
  };
}

export const fixtureShippingAddress = {
  recipientName: 'Order fixture',
  phone: '+15550100000',
  city: 'Damascus',
  details: 'Fixture street, building 12',
};

export async function raceWhileLocked(
  dataSource: DataSource,
  lock: (locker: QueryRunner) => Promise<unknown>,
  requests: [HttpTest, HttpTest],
  { queueInOrder = false } = {},
) {
  const locker = dataSource.createQueryRunner();
  try {
    await locker.startTransaction();
    await lock(locker);
    const [{ pid }]: { pid: number }[] = await locker.query(
      'SELECT pg_backend_pid() AS pid',
    );
    const waitForBlocked = (count: number) =>
      expect
        .poll(
          async () => {
            // A row waiter can queue behind the other HTTP transaction.
            const [result]: { waiting: number }[] = await dataSource.query(
              `
          WITH RECURSIVE blocked(pid) AS (
            SELECT $1::integer
            UNION
            SELECT activity.pid
            FROM pg_stat_activity AS activity
            JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(activity.pid))
            WHERE activity.datname = current_database()
          )
          SELECT count(*)::int - 1 AS waiting FROM blocked
        `,
              [pid],
            );
            return result.waiting;
          },
          { timeout: 2_500 },
        )
        .toBe(count);
    const pending: Promise<HttpResponse>[] = [];
    try {
      for (const test of requests) {
        const response = Promise.resolve(test.timeout({ deadline: 4_000 }));
        pending.push(response);
        // Observe failures while waiting for the row lock before collecting responses.
        void response.catch(() => undefined);
        if (queueInOrder) await waitForBlocked(pending.length);
      }
      if (!queueInOrder) await waitForBlocked(requests.length);
    } finally {
      await locker.rollbackTransaction();
      await Promise.allSettled(pending);
    }
    return Promise.all(pending);
  } finally {
    try {
      if (locker.isTransactionActive) await locker.rollbackTransaction();
    } finally {
      await locker.release();
    }
  }
}

export async function createAuthFixtures(app: INestApplication) {
  const users = app.get(DataSource).getRepository(User);
  const password = randomUUID();
  const passwordHash = await hashUserPassword(password);
  let fixtureNumber = 0;

  function client() {
    return request.agent(app.getHttpServer());
  }

  function seedUser(role = UserRole.CUSTOMER, isVerified = true) {
    fixtureNumber += 1;
    return users.save({
      email: `e2e-${fixtureNumber}@example.test`,
      fullName: 'E2E fixture',
      phone: `+1555000${String(fixtureNumber).padStart(4, '0')}`,
      passwordHash,
      role,
      isVerified,
    });
  }

  async function signIn(user: User) {
    const agent = client();
    const bootstrap = await agent.get(csrfPath).expect(200);
    const anonymousToken: string = bootstrap.body.csrfToken;
    await agent
      .post(loginPath)
      .set('X-CSRF-Token', anonymousToken)
      .send({ email: user.email, password })
      .expect(200);
    const response = await agent.get(csrfPath).expect(200);
    const token: string = response.body.csrfToken;
    const cookies: unknown = response.headers['set-cookie'];
    const value: unknown = Array.isArray(cookies) ? cookies[0] : cookies;
    if (typeof value !== 'string') throw new Error('Expected a session cookie');
    return { agent, token, anonymousToken, cookie: value.split(';')[0] };
  }

  return { client, password, seedUser, signIn };
}
