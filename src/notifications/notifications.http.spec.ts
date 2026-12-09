import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { sessionGuardProviders } from '../authentication/guards/session-guard.providers.js';
import { AuthenticationController } from '../authentication/authentication.controller.js';
import { AuthenticationService } from '../authentication/authentication.service.js';
import { SessionIdentityService } from '../authentication/session-identity.service.js';
import { UsersService } from '../users/users.service.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../config/session.config.js';
import { configureHttp } from '../http.config.js';
import { Notification } from './notification.entity.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

const path = '/api/v1/notifications';
const csrfPath = '/api/v1/auth/csrf-token';
const user = {
  id: randomUUID(),
  email: 'customer@example.test',
  fullName: 'Customer fixture',
  phone: '+15550100000',
  role: UserRole.CUSTOMER,
  isVerified: true,
};
const row = {
  id: randomUUID(),
  recipientId: user.id,
  orderId: randomUUID(),
  type: 'ORDER_STATUS_CHANGED',
  orderStatus: 'READY_FOR_DELIVERY',
  title: 'طلبك جاهز للتسليم',
  message: 'أصبح طلبك جاهزاً للتسليم.',
  readAt: null,
  createdAt: new Date('2026-12-06T12:30:00.000Z'),
};
const publicRow = {
  id: row.id,
  orderId: row.orderId,
  type: row.type,
  title: row.title,
  message: row.message,
  readAt: null,
  createdAt: row.createdAt.toISOString(),
};

describe('Notifications HTTP contract', () => {
  const pendingUser = { ...user, id: randomUUID(), isVerified: false };
  let app: INestApplication;
  const repository = {
    findAndCount: vi.fn().mockResolvedValue([[row], 1]),
    countBy: vi.fn().mockResolvedValue(1),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
    findOneBy: vi.fn(),
  };

  beforeAll(async () => {
    vi.stubEnv('CSRF_DISABLED', 'false');
    const module = await Test.createTestingModule({
      controllers: [NotificationsController, AuthenticationController],
      providers: [
        ...sessionGuardProviders,
        SessionIdentityService,
        {
          provide: UsersService,
          useValue: {
            findById: (id: string) => {
              const account = [user, pendingUser].find(
                (candidate) => candidate.id === id,
              );
              return account ? { ...account, credentialVersion: 1 } : null;
            },
          },
        },
        NotificationsService,
        { provide: getRepositoryToken(Notification), useValue: repository },
        {
          provide: AuthenticationService,
          useValue: {
            login: ({ email }: { email: string }, req: Request) => {
              req.session.credentialVersion = 1;
              req.session.user =
                email === 'pending@example.test' ? pendingUser : user;
              return { user: req.session.user };
            },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.use(
      await createSessionMiddleware(
        new ConfigService({
          SESSION_STORE: 'memory',
          SESSION_SECRET: randomUUID(),
        }),
      ),
    );
    await configureHttp(app);
    await app.init();
  });

  beforeEach(() => vi.clearAllMocks());

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  async function signIn(email = 'customer@example.test') {
    const agent = request.agent(app.getHttpServer());
    const { body } = await agent.get(csrfPath).expect(200);
    const token: string = body.csrfToken;
    await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', token)
      .send({ email, password: 'FixtureOnly1!' })
      .expect(200);
    return { agent, token };
  }

  it('serializes only public fields, numeric pagination and count, with private cache headers', async () => {
    const { agent } = await signIn();
    await agent
      .get(path)
      .expect('Cache-Control', 'private, no-store')
      .expect(200, {
        data: [publicRow],
        pagination: { page: 1, limit: 20, total: 1 },
      });
    await agent
      .get(`${path}/unread-count`)
      .expect('Cache-Control', 'private, no-store')
      .expect(200, { count: 1 });
    expect(repository.findAndCount).toHaveBeenCalledExactlyOnceWith({
      where: { recipientId: user.id, type: 'ORDER_STATUS_CHANGED' },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: 0,
      take: 20,
    });
  });

  it('rejects invalid, out-of-range, repeated and unexpected pagination inputs', async () => {
    const { agent } = await signIn();
    for (const query of [
      'page=0',
      'page=1000001',
      'page=2.5',
      'page=1&page=2',
      'limit=0',
      'limit=101',
      'limit=2e1',
      'recipientId=other',
    ]) {
      const { body } = await agent.get(`${path}?${query}`).expect(400);
      expect(body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(repository.findAndCount).not.toHaveBeenCalled();
    await agent.get(`${path}?page=1000000&limit=100`).expect(200, {
      data: [publicRow],
      pagination: { page: 1000000, limit: 100, total: 1 },
    });
  });

  it('requires a verified session and a matching CSRF token for writes', async () => {
    const anonymous = request.agent(app.getHttpServer());
    await anonymous.get(path).expect(401);
    await anonymous.get(`${path}/unread-count`).expect(401);
    await anonymous.patch(`${path}/read-all`).expect(403);
    const { body } = await anonymous.get(csrfPath).expect(200);
    await anonymous
      .patch(`${path}/${row.id}/read`)
      .set('X-CSRF-Token', body.csrfToken)
      .expect(401);
    await anonymous
      .patch(`${path}/read-all`)
      .set('X-CSRF-Token', body.csrfToken)
      .expect(401);
    const { agent: pending } = await signIn('pending@example.test');
    await pending.get(path).expect(403);
    const { agent } = await signIn();
    const rejected = await agent.patch(`${path}/${row.id}/read`).expect(403);
    expect(rejected.body.error.code).toBe('CSRF_TOKEN_INVALID');
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('keeps PATCH bodyless and returns only public read results', async () => {
    const { agent, token } = await signIn();
    const readAt = new Date('2026-12-06T12:31:00.000Z');
    repository.findOneBy.mockResolvedValueOnce({ ...row, readAt });
    await agent
      .patch(`${path}/${row.id}/read`)
      .set('X-CSRF-Token', token)
      .expect('Cache-Control', 'private, no-store')
      .expect(200, { ...publicRow, readAt: readAt.toISOString() });
    await agent
      .patch(`${path}/read-all`)
      .set('X-CSRF-Token', token)
      .expect('Cache-Control', 'private, no-store')
      .expect(200, { updatedCount: 1 });
    for (const route of [`${path}/${row.id}/read`, `${path}/read-all`]) {
      const { body } = await agent
        .patch(route)
        .set('X-CSRF-Token', token)
        .send({ recipientId: randomUUID() })
        .expect(400);
      expect(body.error.code).toBe('VALIDATION_ERROR');
    }
    await agent
      .patch(`${path}/bad-id/read`)
      .set('X-CSRF-Token', token)
      .expect(404);
    expect(repository.update).toHaveBeenCalledTimes(2);
  });
});
