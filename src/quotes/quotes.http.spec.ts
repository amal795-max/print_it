import 'reflect-metadata';
import { Global, Module, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { sessionGuardProviders } from '../authentication/guards/session-guard.providers.js';
import { DataSource } from 'typeorm';
import { OtpService } from '../authentication/otp/otp.service.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../config/session.config.js';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import { configureHttp } from '../http.config.js';
import { OrderItem } from '../orders/order-item.entity.js';
import { Order } from '../orders/order.entity.js';
import { UsersService } from '../users/users.service.js';
import { Quote } from './quote.entity.js';
import { QuotesModule } from './quotes.module.js';

const requestId = randomUUID();
const owner = {
  credentialVersion: 1,
  id: randomUUID(),
  email: 'owner@example.com',
  role: UserRole.CUSTOMER,
  isVerified: true,
};
const other = { ...owner, id: randomUUID(), email: 'other@example.com' };
const admin = {
  ...owner,
  id: randomUUID(),
  email: 'admin@example.com',
  role: UserRole.ADMIN,
};
const unverified = {
  ...admin,
  id: randomUUID(),
  email: 'unverified@example.com',
  isVerified: false,
};
const input = {
  quantity: 3,
  material: 'PETG',
  unitPrice: '0.29',
  estimatedProductionDays: 5,
};
const csrfPath = '/api/v1/auth/csrf-token';
const issuePath = (id: string) => `/api/v1/admin/custom-requests/${id}/quotes`;
const quotePath = (id: string) => `/api/v1/quotes/${id}`;
const previewPath = (id: string) => `${quotePath(id)}/shipping-preview`;
const fixtureShippingFee = '20.13';
const shippingAddress = {
  recipientName: 'Ahmad Mohammad',
  phone: '0912345678',
  city: 'Damascus',
  details: 'Al Mazzeh, building 12, floor 2',
};

let parent: CustomRequest;
let stored: Quote | undefined;
let storedOrder: Order | undefined;
let storedItem: OrderItem | undefined;
let failNextOrderItemSave: boolean;
let configuredShippingFee: string | undefined;
let transactionTail: Promise<unknown>;
const quoteRepository = {
  findOneBy: vi.fn(
    async (where: { id: string; request: { customerId: string } }) =>
      where.id === stored?.id && where.request.customerId === owner.id
        ? stored
        : null,
  ),
};
const manager = {
  query: vi.fn().mockResolvedValue([]),
  findOne: vi.fn(
    async (
      entity: unknown,
      {
        where,
      }: { where: { id?: string; customerId?: string; quoteId?: string } },
    ) => {
      if (entity === Quote) return where.id === stored?.id ? stored : null;
      if (entity === CustomRequest) {
        return where.id === parent.id &&
          (where.customerId === undefined ||
            where.customerId === parent.customerId)
          ? parent
          : null;
      }
      const item = storedItem;
      if (entity === OrderItem && item && where.quoteId === item.quoteId) {
        item.order = storedOrder!;
        item.review = null;
        return item;
      }
      return null;
    },
  ),
  create: vi.fn((entity: new () => object, values: object) =>
    Object.assign(new entity(), values),
  ),
  save: vi.fn(async (...args: unknown[]) => {
    if (args.length === 1) {
      stored = Object.assign(new Quote(), args[0], { id: randomUUID() });
      return stored;
    }
    const [entity, values] = args;
    if (entity === Order) {
      storedOrder = Object.assign(new Order(), values, { id: randomUUID() });
      return storedOrder;
    }
    if (entity === OrderItem) {
      if (failNextOrderItemSave) {
        failNextOrderItemSave = false;
        throw new Error('simulated order item failure');
      }
      storedItem = Object.assign(new OrderItem(), values, {
        id: randomUUID(),
      });
      return storedItem;
    }
    throw new Error('Unexpected entity save');
  }),
  update: vi.fn(
    async (entity: unknown, _id: string, changes: Record<string, unknown>) => {
      if (entity === CustomRequest) Object.assign(parent, changes);
      if (entity === Quote && stored) Object.assign(stored, changes);
      return { affected: 1 };
    },
  ),
};
const dataSource = {
  options: { type: 'postgres' },
  entityMetadatas: [],
  getRepository: (entity: unknown) => (entity === Quote ? quoteRepository : {}),
  transaction: vi.fn(
    (
      _isolation: string,
      work: (context: typeof manager) => Promise<unknown>,
    ) => {
      // Model the database's serialization of writers to this request.
      const result = transactionTail.then(async () => {
        const requestStatus = parent.status;
        const quoteBefore = stored;
        const quoteStatus = stored?.status;
        const orderSnapshot = storedOrder;
        const itemSnapshot = storedItem;
        try {
          return await work(manager);
        } catch (error) {
          parent.status = requestStatus;
          if (quoteBefore && quoteStatus) quoteBefore.status = quoteStatus;
          stored = quoteBefore;
          storedOrder = orderSnapshot;
          storedItem = itemSnapshot;
          throw error;
        }
      });
      transactionTail = result.catch(() => undefined);
      return result;
    },
  ),
};

@Global()
@Module({
  providers: [{ provide: DataSource, useValue: dataSource }],
  exports: [DataSource],
})
class TestDatabaseModule {}

describe('Quotes HTTP API', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [TestDatabaseModule, AuthenticationModule, QuotesModule],
      providers: sessionGuardProviders,
    })
      .overrideProvider(UsersService)
      .useValue({
        findByEmailWithPassword: async (email: string) =>
          [owner, other, admin, unverified].find(
            (user) => user.email === email,
          ) ?? null,
        findById: async (id: string) => {
          const user = [owner, other, admin, unverified].find(
            (account) => account.id === id,
          );
          return user ? { ...user } : null;
        },
        validatePassword: async () => true,
      })
      .overrideProvider(OtpService)
      .useValue({})
      .overrideProvider(ConfigService)
      .useValue({
        get: (key: string) =>
          key === 'SHIPPING_FEE_SYP' ? configuredShippingFee : undefined,
      })
      .compile();
    app = module.createNestApplication({ logger: false });
    app.use(
      await createSessionMiddleware(
        new ConfigService({
          SESSION_STORE: 'memory',
          SESSION_NAME: 'sid',
          SESSION_SECRET: 'quotes-http-test-only',
          NODE_ENV: 'test',
        }),
      ),
    );
    await configureHttp(app);
    await app.init();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    parent = Object.assign(new CustomRequest(), {
      id: requestId,
      customerId: owner.id,
      type: 'BROKEN_PART',
      title: 'Replacement gear',
      description: 'A replacement gear for the kitchen mixer',
      status: 'UNDER_REVIEW',
      quantity: input.quantity,
      preferredMaterial: 'PLA',
      preferredColor: 'White',
    });
    stored = undefined;
    storedOrder = undefined;
    storedItem = undefined;
    failNextOrderItemSave = false;
    configuredShippingFee = fixtureShippingFee;
    transactionTail = Promise.resolve();
  });

  afterAll(async () => {
    await app?.close();
  });

  async function bootstrap(agent = request.agent(app.getHttpServer())) {
    const response = await agent.get(csrfPath).expect(200);
    return { agent, token: response.body.csrfToken as string };
  }

  async function loginAttempt(actor: typeof owner) {
    const { agent, token } = await bootstrap();
    return {
      agent,
      initialToken: token,
      response: agent
        .post('/api/v1/auth/login')
        .set('X-CSRF-Token', token)
        .send({ email: actor.email, password: 'LocalFixture1!' }),
    };
  }

  async function login(actor: typeof owner) {
    const { agent, initialToken, response } = await loginAttempt(actor);
    await response.expect(200);
    return { ...(await bootstrap(agent)), initialToken };
  }

  function issue(
    { agent, token }: Awaited<ReturnType<typeof bootstrap>>,
    body: object = input,
    id: string = requestId,
  ) {
    return agent.post(issuePath(id)).set('X-CSRF-Token', token).send(body);
  }

  function decide(
    { agent, token }: Awaited<ReturnType<typeof bootstrap>>,
    id: string,
    body: object,
  ) {
    return agent.patch(quotePath(id)).set('X-CSRF-Token', token).send(body);
  }

  it('requires a verified ADMIN session before issuing a quote', async () => {
    await issue(await bootstrap()).expect(401);
    await issue(await login(owner)).expect(403);
    const pending = await loginAttempt(unverified);
    await pending.response.expect(403);
    await issue({ agent: pending.agent, token: pending.initialToken }).expect(
      401,
    );
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects missing, stale, and cross-session CSRF tokens before writes', async () => {
    const { agent, initialToken } = await login(admin);
    const assertCsrf = (body: unknown) =>
      expect(body).toEqual({
        error: {
          code: 'CSRF_TOKEN_INVALID',
          message: 'Missing or invalid CSRF token',
          details: {
            hasSession: expect.any(Boolean),
            hasSessionToken: expect.any(Boolean),
            hasCsrfHeader: expect.any(Boolean),
            hint: expect.any(String),
          },
        },
      });
    assertCsrf(
      (await agent.post(issuePath(requestId)).send(input).expect(403)).body,
    );
    assertCsrf((await issue({ agent, token: initialToken }).expect(403)).body);
    assertCsrf(
      (await issue({ agent, token: (await bootstrap()).token }).expect(403))
        .body,
    );
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('validates input types, ranges, formatting, and server-owned fields', async () => {
    const session = await login(admin);
    const invalidFields = [
      { quantity: '3' },
      { quantity: 0 },
      { quantity: 101 },
      { quantity: 3.5 },
      { material: 'P' },
      { material: 'P'.repeat(101) },
      { material: 'PET\0G' },
      { unitPrice: 0.29 },
      { unitPrice: '0.290' },
      { unitPrice: '-0.29' },
      { unitPrice: '00.29' },
      { unitPrice: '10000000000.00' },
      { estimatedCost: '0.2' },
      { estimatedProductionDays: 91 },
      { notes: null },
      { notes: 'N'.repeat(2001) },
      { currency: 'SYP' },
      { total: '0.87' },
      { expiresAt: '2026-01-01T00:00:00Z' },
    ];
    for (const fields of invalidFields) {
      const response = await issue(session, { ...input, ...fields }).expect(
        400,
      );
      expect(response.body.error).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: {
          fields: expect.arrayContaining([
            expect.objectContaining({ field: Object.keys(fields)[0] }),
          ]),
        },
      });
    }
    await issue(session, {}).expect(400);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects invalid request state, missing requests, mismatched quantity, and total overflow', async () => {
    const session = await login(admin);
    await issue(session, input, randomUUID()).expect(404);
    await issue(session, input, 'invalid').expect(404);
    await issue(session, { ...input, quantity: 2 }).expect(400);
    await issue(session, { ...input, unitPrice: '3333333333.34' }).expect(400);
    parent.status = 'SUBMITTED';
    const conflict = await issue(session).expect(409);
    expect(conflict.body.error.code).toBe('INVALID_STATE');
    expect(manager.save).not.toHaveBeenCalled();
    expect(parent.status).toBe('SUBMITTED');
  });

  it('issues a quote with internal cost and serves exactly the public fields to the owner', async () => {
    const session = await login(admin);
    const issued = await issue(session, {
      ...input,
      notes: 'Includes design work',
      estimatedCost: '0.41',
    })
      .expect('Cache-Control', 'private, no-store')
      .expect(201);
    const { estimatedCost, ...publicQuote } = issued.body;
    expect(estimatedCost).toBe('0.41');
    expect(publicQuote).toEqual({
      id: expect.any(String),
      customRequestId: requestId,
      preparedByAdminId: admin.id,
      quantity: 3,
      material: 'PETG',
      unitPrice: '0.29',
      total: '0.87',
      currency: 'SYP',
      estimatedProductionDays: 5,
      notes: 'Includes design work',
      status: 'SENT',
      createdAt: expect.any(String),
      expiresAt: expect.any(String),
    });
    expect(
      Date.parse(publicQuote.expiresAt) - Date.parse(publicQuote.createdAt),
    ).toBe(604_800_000);
    expect(parent.status).toBe('QUOTED');
    await issue(session).expect(409);

    const path = quotePath(publicQuote.id);
    const customer = await login(owner);
    const otherCustomer = await login(other);
    await customer.agent
      .get(path)
      .expect('Cache-Control', 'private, no-store')
      .expect(200, publicQuote);
    const missing = await customer.agent
      .get(quotePath(randomUUID()))
      .expect(404);
    await customer.agent.get(quotePath('invalid')).expect(404, missing.body);
    await otherCustomer.agent.get(path).expect(404, missing.body);
    await session.agent.get(path).expect(404, missing.body);
    await request(app.getHttpServer()).get(path).expect(401);
    await decide(customer, publicQuote.id, {}).expect(400);
  });

  it('returns an effective EXPIRED status with no additional writes', async () => {
    const issued = await issue(await login(admin), {
      ...input,
      estimatedCost: null,
    }).expect(201);
    expect(issued.body.estimatedCost).toBeNull();
    stored!.createdAt = new Date(Date.now() - 604_800_001);
    stored!.expiresAt = new Date(stored!.createdAt.getTime() + 604_800_000);
    const { agent } = await login(owner);
    const response = await agent.get(quotePath(issued.body.id)).expect(200);
    expect(response.body.status).toBe('EXPIRED');
    expect(response.body).not.toHaveProperty('estimatedCost');
    expect(stored!.status).toBe('SENT');
    expect(dataSource.transaction).toHaveBeenCalledOnce();
  });

  it('requires a verified owner CUSTOMER session and decision CSRF token', async () => {
    const issued = await issue(await login(admin)).expect(201);
    await decide(await bootstrap(), issued.body.id, {
      status: 'DECLINED',
    }).expect(401);
    await decide(await login(admin), issued.body.id, {
      status: 'DECLINED',
    }).expect(403);

    const pending = await loginAttempt(unverified);
    await pending.response.expect(403);
    await decide(
      { agent: pending.agent, token: pending.initialToken },
      issued.body.id,
      { status: 'DECLINED' },
    ).expect(401);

    const customer = await login(owner);
    await customer.agent
      .patch(quotePath(issued.body.id))
      .send({ status: 'DECLINED' })
      .expect(403);
    await decide(
      { agent: customer.agent, token: customer.initialToken },
      issued.body.id,
      { status: 'DECLINED' },
    ).expect(403);
    expect(stored!.status).toBe('SENT');
  });

  it('does not expose another customer quote during a decision', async () => {
    const issued = await issue(await login(admin)).expect(201);
    const missing = await decide(await login(owner), randomUUID(), {
      status: 'DECLINED',
    }).expect(404);
    await decide(await login(other), issued.body.id, {
      status: 'DECLINED',
    }).expect(404, missing.body);
    expect(stored!.status).toBe('SENT');
    expect(storedOrder).toBeUndefined();
  });

  it('validates the canonical decision variants and complete shipping address', async () => {
    const issued = await issue(await login(admin)).expect(201);
    const customer = await login(owner);
    const invalid = [
      {},
      { status: 'PENDING' },
      { status: 'ACCEPTED' },
      { status: 'DECLINED', shippingAddress },
      {
        status: 'ACCEPTED',
        expectedShippingFee: fixtureShippingFee,
        shippingAddress: { ...shippingAddress, phone: '1234' },
      },
      {
        status: 'ACCEPTED',
        expectedShippingFee: fixtureShippingFee,
        shippingAddress: { ...shippingAddress, street: 'not canonical' },
      },
      {
        status: 'ACCEPTED',
        expectedShippingFee: fixtureShippingFee,
        shippingAddress: { ...shippingAddress, latitude: 33.5 },
      },
      {
        status: 'ACCEPTED',
        expectedShippingFee: fixtureShippingFee,
        shippingAddress: {
          ...shippingAddress,
          latitude: 33.5,
          longitude: 181,
        },
      },
      { status: 'DECLINED', shippingFee: '0.00' },
      { status: 'DECLINED', expectedShippingFee: '20.13' },
      { status: 'ACCEPTED', shippingAddress, expectedShippingFee: null },
      { status: 'ACCEPTED', shippingAddress, expectedShippingFee: 20.13 },
    ];
    for (const body of invalid) {
      const response = await decide(customer, issued.body.id, body).expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
    }
    expect(stored!.status).toBe('SENT');
    expect(storedOrder).toBeUndefined();
  });

  it('requires fee confirmation only for acceptance', async () => {
    const issued = await issue(await login(admin)).expect(201);
    const customer = await login(owner);
    dataSource.transaction.mockClear();
    const rejected = await decide(customer, issued.body.id, {
      status: 'ACCEPTED',
      shippingAddress,
    }).expect(400);

    expect(rejected.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { fields: [{ field: 'expectedShippingFee' }] },
    });
    expect(dataSource.transaction).not.toHaveBeenCalled();
    expect(stored!.status).toBe('SENT');

    const declined = await decide(customer, issued.body.id, {
      status: 'DECLINED',
    }).expect(200);
    expect(declined.body.order).toBeNull();
  });

  it('accepts a quote with exact money, approved snapshots, and no payment', async () => {
    const issued = await issue(await login(admin), {
      ...input,
      notes: 'Approved manufacturing details',
      estimatedCost: '0.41',
    }).expect(201);
    const response = await decide(await login(owner), issued.body.id, {
      status: 'ACCEPTED',
      expectedShippingFee: fixtureShippingFee,
      shippingAddress: {
        ...shippingAddress,
        latitude: 33.503,
        longitude: 36.25,
      },
    })
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
    const { estimatedCost: _estimatedCost, ...publicQuote } = issued.body;

    expect(response.body).toEqual({
      quote: {
        ...publicQuote,
        status: 'ACCEPTED',
      },
      order: {
        id: expect.any(String),
        customerId: owner.id,
        source: 'CUSTOM',
        status: 'PENDING_PAYMENT',
        items: [
          {
            id: expect.any(String),
            orderId: expect.any(String),
            sourceType: 'CUSTOM',
            productVariantId: null,
            quoteId: issued.body.id,
            title: parent.title,
            material: 'PETG',
            color: null,
            quantity: 3,
            unitPrice: '0.29',
            lineTotal: '0.87',
            reviewed: false,
            fulfillmentMode: 'MADE_TO_ORDER',
            estimatedProductionDays: 5,
          },
        ],
        shippingAddress: {
          ...shippingAddress,
          latitude: 33.503,
          longitude: 36.25,
        },
        subtotal: '0.87',
        shippingFee: '20.13',
        total: '21.00',
        currency: 'SYP',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      },
    });
    expect(response.body.order).not.toHaveProperty('paymentAttempts');
    expect(storedItem).toMatchObject({
      materialSnapshot: 'PETG',
      colorSnapshot: null,
      estimatedCost: '0.41',
    });
    expect(parent.status).toBe('QUOTED');
  });

  it('previews the fixed fee only for the verified owner without writing', async () => {
    configuredShippingFee = '300.00';
    const issued = await issue(await login(admin)).expect(201);
    const id = issued.body.id as string;
    const customer = await login(owner);
    vi.clearAllMocks();

    await request(app.getHttpServer()).get(previewPath(id)).expect(401);
    await (await login(admin)).agent.get(previewPath(id)).expect(403);
    await (await login(other)).agent.get(previewPath(id)).expect(404);
    await customer.agent
      .get(previewPath(id))
      .expect('Cache-Control', 'private, no-store')
      .expect(200, {
        subtotal: '0.87',
        shippingFee: '300.00',
        total: '300.87',
        currency: 'SYP',
      });
    expect(stored!.status).toBe('SENT');
    expect(storedOrder).toBeUndefined();
    expect(dataSource.transaction).not.toHaveBeenCalled();

    stored!.expiresAt = new Date(Date.now());
    await customer.agent.get(previewPath(id)).expect(409);
    stored!.status = 'DECLINED';
    await customer.agent.get(previewPath(id)).expect(409);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('rejects a stale preview and keeps the accepted order at its original price', async () => {
    configuredShippingFee = '300.00';
    const issued = await issue(await login(admin)).expect(201);
    const id = issued.body.id as string;
    const customer = await login(owner);
    const preview = await customer.agent.get(previewPath(id)).expect(200);
    const acceptance = {
      status: 'ACCEPTED',
      shippingAddress,
      expectedShippingFee: preview.body.shippingFee,
    };

    configuredShippingFee = '301.00';
    const conflict = await decide(customer, id, acceptance).expect(409);
    expect(conflict.body.error.code).toBe('SHIPPING_PRICE_CHANGED');
    expect(stored!.status).toBe('SENT');
    expect(storedOrder).toBeUndefined();
    expect(storedItem).toBeUndefined();

    const refreshed = await customer.agent.get(previewPath(id)).expect(200);
    const confirmedAcceptance = {
      ...acceptance,
      expectedShippingFee: refreshed.body.shippingFee,
    };
    const accepted = await decide(customer, id, confirmedAcceptance).expect(
      200,
    );
    expect(accepted.body.order).toMatchObject(refreshed.body);
    expect(storedOrder).toMatchObject(refreshed.body);

    configuredShippingFee = '302.00';
    await decide(customer, id, confirmedAcceptance).expect(200, accepted.body);
    await customer.agent.get(previewPath(id)).expect(409);
  });

  it('fails pricing without a configured fee and still allows decline', async () => {
    configuredShippingFee = undefined;
    const issued = await issue(await login(admin)).expect(201);
    const id = issued.body.id as string;
    const customer = await login(owner);
    await customer.agent.get(previewPath(id)).expect(500);
    await decide(customer, id, {
      status: 'ACCEPTED',
      shippingAddress,
      expectedShippingFee: fixtureShippingFee,
    }).expect(500);
    expect(stored!.status).toBe('SENT');
    expect(storedOrder).toBeUndefined();
    await decide(customer, id, { status: 'DECLINED' }).expect(200);
  });

  it('declines once without creating an order and rejects conflicting decisions', async () => {
    const issued = await issue(await login(admin)).expect(201);
    const customer = await login(owner);
    const declined = await decide(customer, issued.body.id, {
      status: 'DECLINED',
    }).expect(200);
    const { estimatedCost: _estimatedCost, ...publicQuote } = issued.body;
    expect(declined.body).toEqual({
      quote: { ...publicQuote, status: 'DECLINED' },
      order: null,
    });
    expect(storedOrder).toBeUndefined();
    expect(storedItem).toBeUndefined();
    expect(parent.status).toBe('QUOTED');

    for (const body of [
      { status: 'DECLINED' },
      {
        status: 'ACCEPTED',
        shippingAddress,
        expectedShippingFee: fixtureShippingFee,
      },
    ]) {
      const conflict = await decide(customer, issued.body.id, body).expect(409);
      expect(conflict.body.error.code).toBe('INVALID_STATE');
    }
    expect(storedOrder).toBeUndefined();
  });

  it.each(['SENT', 'EXPIRED'] as const)(
    'returns the same expiry conflict for a %s quote without creating an order',
    async (status) => {
      const issued = await issue(await login(admin)).expect(201);
      stored!.expiresAt = new Date(Date.now());
      stored!.status = status;
      const customer = await login(owner);
      const conflict = await decide(customer, issued.body.id, {
        status: 'ACCEPTED',
        shippingAddress,
        expectedShippingFee: fixtureShippingFee,
      }).expect(409);
      const preview = await customer.agent
        .get(previewPath(issued.body.id))
        .expect(409);
      for (const response of [conflict, preview]) {
        expect(response.body.error).toMatchObject({
          code: 'INVALID_STATE',
          message: 'Quote has expired',
        });
      }
      expect(stored!.status).toBe(status);
      expect(storedOrder).toBeUndefined();
    },
  );

  it('returns the same order for repeated and concurrent acceptance', async () => {
    const issued = await issue(await login(admin)).expect(201);
    const [first, second] = await Promise.all([login(owner), login(owner)]);
    const responses = await Promise.all([
      decide(first, issued.body.id, {
        status: 'ACCEPTED',
        shippingAddress,
        expectedShippingFee: fixtureShippingFee,
      }),
      decide(second, issued.body.id, {
        status: 'ACCEPTED',
        shippingAddress: { ...shippingAddress, city: 'Aleppo' },
        expectedShippingFee: fixtureShippingFee,
      }),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    expect(responses[0].body.order.id).toBe(responses[1].body.order.id);
    expect(responses[1].body.order.shippingAddress.city).toBe('Damascus');
    expect(
      manager.save.mock.calls.filter(([entity]) => entity === Order),
    ).toHaveLength(1);
    expect(
      manager.save.mock.calls.filter(([entity]) => entity === OrderItem),
    ).toHaveLength(1);
  });

  it('rolls back quote and order writes when order-item creation fails', async () => {
    const issued = await issue(await login(admin)).expect(201);
    const customer = await login(owner);
    failNextOrderItemSave = true;
    await decide(customer, issued.body.id, {
      status: 'ACCEPTED',
      shippingAddress,
      expectedShippingFee: fixtureShippingFee,
    }).expect(500);
    expect(stored!.status).toBe('SENT');
    expect(storedOrder).toBeUndefined();
    expect(storedItem).toBeUndefined();

    await decide(customer, issued.body.id, {
      status: 'ACCEPTED',
      shippingAddress,
      expectedShippingFee: fixtureShippingFee,
    }).expect(200);
    expect(stored!.status).toBe('ACCEPTED');
  });

  it('serves the implemented quote operations in runtime Swagger', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);
    expect(response.body.paths['/quotes/{id}'].patch).toMatchObject({
      operationId: 'decideQuote',
      requestBody: {
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/QuoteDecisionInput' },
          },
        },
      },
    });
    expect(
      response.body.paths['/quotes/{id}/shipping-preview'].get,
    ).toMatchObject({
      operationId: 'previewQuoteShipping',
      responses: {
        '200': {
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/QuoteShippingPreview' },
            },
          },
        },
      },
    });
    expect(
      response.body.components.schemas.AcceptQuoteInput.properties
        .expectedShippingFee,
    ).toMatchObject({ type: 'string' });
    expect(
      response.body.components.schemas.AcceptQuoteInput.required,
    ).toContain('expectedShippingFee');
    expect(response.body.components.schemas.DeclineQuoteInput.required).toEqual(
      ['status'],
    );
    expect(response.body.components.schemas.Order).toBeDefined();
    expect(response.body.paths['/orders']).toEqual({
      post: expect.objectContaining({ operationId: 'createCatalogOrder' }),
      get: expect.objectContaining({ operationId: 'listMyOrders' }),
    });
  });

  it('returns one creation and one conflict for concurrent quote submissions', async () => {
    const [first, second] = await Promise.all([login(admin), login(admin)]);
    const results = await Promise.all([issue(first), issue(second)]);
    expect(results.map(({ status }) => status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    expect(results.find(({ status }) => status === 409)?.body.error.code).toBe(
      'INVALID_STATE',
    );
    expect(manager.save).toHaveBeenCalledOnce();
    expect(parent.status).toBe('QUOTED');
  });
});
