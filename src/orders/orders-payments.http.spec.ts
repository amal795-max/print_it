import 'reflect-metadata';
import { Global, Module, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { sessionGuardProviders } from '../authentication/guards/session-guard.providers.js';
import { OtpService } from '../authentication/otp/otp.service.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../config/session.config.js';
import { configureHttp } from '../http.config.js';
import { PaymentAttemptsController } from '../payments/payment-attempts.controller.js';
import { PaymentAttemptsService } from '../payments/payment-attempts.service.js';
import { UsersService } from '../users/users.service.js';
import { AdminOrdersController } from './admin-orders.controller.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

const owner = {
  credentialVersion: 1,
  id: randomUUID(),
  fullName: 'Order Owner',
  email: 'order.owner@example.test',
  phone: '+963912345670',
  role: UserRole.CUSTOMER,
  isVerified: true,
};
const admin = {
  ...owner,
  id: randomUUID(),
  email: 'order.admin@example.test',
  role: UserRole.ADMIN,
};
const unverified = {
  ...owner,
  id: randomUUID(),
  email: 'order.pending@example.test',
  isVerified: false,
};
const orderId = randomUUID();
const attemptId = randomUUID();
const orderResponse = {
  id: orderId,
  customerId: owner.id,
  source: 'CUSTOM',
  status: 'PENDING_PAYMENT',
  items: [],
  shippingAddress: { city: 'Damascus', legacyLine: 'Preserved' },
  subtotal: '100.00',
  shippingFee: '20.00',
  total: '120.00',
  currency: 'SYP',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
};
const attemptResponse = {
  id: attemptId,
  orderId,
  status: 'SUCCEEDED',
  amount: '120.00',
  currency: 'SYP',
  failureReason: null,
  createdAt: new Date('2026-01-01T00:01:00.000Z'),
};
const orders = {
  listForAdmin: vi.fn(async () => ({ data: [orderResponse] })),
  getForAdmin: vi.fn(),
  advanceForAdmin: vi.fn(),
  list: vi.fn(async (_customerId, query) => ({
    data: [orderResponse],
    pagination: { ...query, total: 1 },
  })),
  get: vi.fn(async (customerId: string, id: string) => {
    if (customerId !== owner.id || id !== orderId) {
      const error = new Error('Order not found') as Error & { status: number };
      error.status = 404;
      throw error;
    }
    return orderResponse;
  }),
};
const payments = {
  list: vi.fn(async () => ({ data: [attemptResponse] })),
  create: vi.fn(async () => ({
    replayed: false,
    body: {
      attempt: attemptResponse,
      order: { ...orderResponse, status: 'CONFIRMED' },
    },
  })),
};

@Global()
@Module({
  providers: [
    {
      provide: DataSource,
      useValue: {
        options: { type: 'postgres' },
        entityMetadatas: [],
        getRepository: () => ({}),
      },
    },
  ],
  exports: [DataSource],
})
class TestDatabaseModule {}

describe('Orders and mock payments HTTP API', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [TestDatabaseModule, AuthenticationModule],
      controllers: [
        AdminOrdersController,
        OrdersController,
        PaymentAttemptsController,
      ],
      providers: [
        ...sessionGuardProviders,
        { provide: OrdersService, useValue: orders },
        { provide: PaymentAttemptsService, useValue: payments },
      ],
    })
      .overrideProvider(UsersService)
      .useValue({
        findByEmailWithPassword: async (email: string) =>
          [owner, admin, unverified].find((user) => user.email === email) ??
          null,
        findById: async (id: string) => {
          const user = [owner, admin, unverified].find(
            (account) => account.id === id,
          );
          return user ? { ...user } : null;
        },
        validatePassword: async () => true,
      })
      .overrideProvider(OtpService)
      .useValue({})
      .compile();
    app = module.createNestApplication({ logger: false });
    app.use(
      await createSessionMiddleware(
        new ConfigService({
          SESSION_STORE: 'memory',
          SESSION_NAME: 'sid',
          SESSION_SECRET: 'orders-http-test-only',
          NODE_ENV: 'test',
        }),
      ),
    );
    await configureHttp(app);
    await app.init();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    payments.create.mockResolvedValue({
      replayed: false,
      body: {
        attempt: attemptResponse,
        order: { ...orderResponse, status: 'CONFIRMED' },
      },
    });
  });

  afterAll(async () => {
    await app?.close();
  });

  async function bootstrap(agent = request.agent(app.getHttpServer())) {
    const response = await agent.get('/api/v1/auth/csrf-token').expect(200);
    return { agent, token: response.body.csrfToken as string };
  }

  async function login(actor = owner) {
    const session = await bootstrap();
    await session.agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', session.token)
      .send({ email: actor.email, password: 'LocalFixture1!' })
      .expect(actor.isVerified ? 200 : 403);
    return actor.isVerified ? bootstrap(session.agent) : session;
  }

  it('requires an administrator session on the admin orders controller', async () => {
    const path = '/api/v1/admin/orders';
    await request(app.getHttpServer()).get(path).expect(401);
    await (await login()).agent.get(path).expect(403);
    await (await login(admin)).agent.get(path).expect(200);
  });

  it('requires a verified CUSTOMER for order reads and isolates invalid identifiers', async () => {
    const path = `/api/v1/orders/${orderId}`;
    await request(app.getHttpServer()).get(path).expect(401);
    await (await login(admin)).agent.get(path).expect(403);
    const pending = await login(unverified);
    await pending.agent.get(path).expect(401);

    const customer = await login();
    await customer.agent
      .get(path)
      .expect('Cache-Control', 'private, no-store')
      .expect(200)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          id: orderId,
          total: '120.00',
          shippingAddress: { legacyLine: 'Preserved' },
        });
      });
    await customer.agent.get('/api/v1/orders/not-a-uuid').expect(404);
  });

  it('requires an ADMIN session to reach order customer summaries', async () => {
    const listPath = '/api/v1/admin/orders';
    const detailPath = `${listPath}/${orderId}`;
    const guest = await bootstrap();
    const customer = await login();
    for (const [session, status] of [[guest, 401], [customer, 403]] as const) {
      await session.agent.get(listPath).expect(status);
      await session.agent.get(detailPath).expect(status);
      await session.agent
        .patch(detailPath)
        .set('X-CSRF-Token', session.token)
        .send({ status: 'IN_PROGRESS' })
        .expect(status);
    }
    expect(orders.listForAdmin).not.toHaveBeenCalled();
    expect(orders.getForAdmin).not.toHaveBeenCalled();
    expect(orders.advanceForAdmin).not.toHaveBeenCalled();
  });

  it('transforms canonical pagination and rejects undocumented filters', async () => {
    const { agent } = await login();
    await agent
      .get('/api/v1/orders?page=2&limit=7')
      .expect(200)
      .expect(({ body }) => {
        expect(body.pagination).toEqual({ page: 2, limit: 7, total: 1 });
      });
    expect(orders.list).toHaveBeenLastCalledWith(owner.id, {
      page: 2,
      limit: 7,
    });
    await agent.get('/api/v1/orders?page=0').expect(400);
    await agent.get('/api/v1/orders?status=CONFIRMED').expect(400);
  });

  it('lists attempts and enforces session-bound CSRF and canonical payment input', async () => {
    const customer = await login();
    const path = `/api/v1/orders/${orderId}/payment-attempts`;
    await customer.agent.get(path).expect(200, {
      data: [
        {
          ...attemptResponse,
          createdAt: attemptResponse.createdAt.toISOString(),
        },
      ],
    });
    await customer.agent
      .post(path)
      .set('Idempotency-Key', 'logical-payment-key')
      .send({ testScenario: 'SUCCESS' })
      .expect(403);
    await customer.agent
      .post(path)
      .set('X-CSRF-Token', customer.token)
      .send({ testScenario: 'SUCCESS' })
      .expect(400);
    await customer.agent
      .post(path)
      .set('X-CSRF-Token', customer.token)
      .set('Idempotency-Key', 'short')
      .send({ testScenario: 'SUCCESS' })
      .expect(400);
    await customer.agent
      .post(path)
      .set('X-CSRF-Token', customer.token)
      .set('Idempotency-Key', 'logical-payment-key')
      .send({ testScenario: 'REAL_BANK' })
      .expect(400);
    expect(payments.create).not.toHaveBeenCalled();
  });

  it('returns 201 for a new mock attempt and 200 for its idempotent replay', async () => {
    const customer = await login();
    const path = `/api/v1/orders/${orderId}/payment-attempts`;
    const requestPayment = () =>
      customer.agent
        .post(path)
        .set('X-CSRF-Token', customer.token)
        .set('Idempotency-Key', 'logical-payment-key')
        .send({ testScenario: 'SUCCESS' });

    await requestPayment()
      .expect('Cache-Control', 'private, no-store')
      .expect(201)
      .expect(({ body }) => {
        expect(body).toMatchObject({
          attempt: { status: 'SUCCEEDED', amount: '120.00', currency: 'SYP' },
          order: { status: 'CONFIRMED' },
        });
      });
    payments.create.mockResolvedValueOnce({
      replayed: true,
      body: {
        attempt: attemptResponse,
        order: { ...orderResponse, status: 'CONFIRMED' },
      },
    });
    await requestPayment().expect(200);
    expect(payments.create).toHaveBeenLastCalledWith(
      owner.id,
      orderId,
      'logical-payment-key',
      { testScenario: 'SUCCESS' },
    );
  });

  it('serves only the implemented order and mock-payment operations in Swagger', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);
    expect(body.paths['/orders']).toEqual({
      get: expect.objectContaining({ operationId: 'listMyOrders' }),
      post: expect.objectContaining({ operationId: 'createCatalogOrder' }),
    });
    expect(body.paths['/orders/{id}']).toEqual({
      get: expect.objectContaining({ operationId: 'getMyOrder' }),
      patch: expect.objectContaining({ operationId: 'cancelMyUnpaidOrder' }),
    });
    expect(body.paths['/orders/{id}/payment-attempts']).toMatchObject({
      get: { operationId: 'listPaymentAttempts' },
      post: {
        operationId: 'createPaymentAttempt',
        requestBody: {
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/MockPaymentInput' },
            },
          },
        },
      },
    });
    expect(
      body.components.schemas.PaymentAttempt.properties.amount,
    ).toMatchObject({ type: 'string' });
  });
});
