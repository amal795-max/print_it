/// <reference types="vite/client" />

import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { expect, vi } from 'vitest';
import { UserRole } from '../../src/authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../../src/config/session.config.js';
import { configureHttp } from '../../src/http.config.js';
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
  mockPayments = false,
  orderNotificationsRedisPort,
}: { mockPayments?: boolean; orderNotificationsRedisPort?: number } = {}) {
  let maintenance: DataSource | undefined;
  let database: string | undefined;
  let app: INestApplication | undefined;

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

      const name = `print_it_e2e_${randomUUID().replaceAll('-', '')}`;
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
      vi.stubEnv('DB_HOST', postgres.host);
      vi.stubEnv('DB_PORT', portText);
      vi.stubEnv('DB_USERNAME', postgres.username);
      vi.stubEnv('DB_PASSWORD', postgres.password);
      vi.stubEnv('DB_NAME', database);
      vi.stubEnv('SESSION_STORE', 'memory');
      vi.stubEnv('SESSION_SECRET', randomUUID());
      vi.stubEnv('SESSION_NAME', 'sid');
      vi.stubEnv('SESSION_MAX_AGE', '86400000');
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
      const module = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = module.createNestApplication({ logger: false });
      const config = app.get(ConfigService);
      app.use(helmet());
      app.use(await createSessionMiddleware(config));
      await configureHttp(app, config.get<string>('FRONTEND_URL'));
      await app.listen(httpPort, postgres.host);
      return app;
    },

    async stop() {
      try {
        await app?.close();
      } finally {
        try {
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
    return { agent, token, anonymousToken };
  }

  return { client, password, seedUser, signIn };
}
