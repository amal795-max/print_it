import 'reflect-metadata';
import { Global, Module, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { OtpService } from '../authentication/otp/otp.service.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../config/session.config.js';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import { configureHttp } from '../http.config.js';
import { UsersService } from '../users/users.service.js';
import { Quote } from './quote.entity.js';
import { QuotesModule } from './quotes.module.js';

const requestId = randomUUID();
const owner = {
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

let parent: Pick<CustomRequest, 'id' | 'quantity' | 'status'>;
let stored: Quote | undefined;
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
  findOne: async (
    _entity: typeof CustomRequest,
    { where }: { where: { id: string } },
  ) => (where.id === parent.id ? parent : null),
  create: (_entity: typeof Quote, values: Partial<Quote>) => values,
  save: vi.fn(async (quote: Partial<Quote>) => {
    stored = Object.assign(new Quote(), quote, { id: randomUUID() });
    return stored;
  }),
  update: async (
    _entity: typeof CustomRequest,
    _id: string,
    changes: Partial<CustomRequest>,
  ) => Object.assign(parent, changes),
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
      const result = transactionTail.then(() => work(manager));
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
      imports: [TestDatabaseModule, QuotesModule],
    })
      .overrideProvider(UsersService)
      .useValue({
        findByEmailWithPassword: async (email: string) =>
          [owner, other, admin, unverified].find(
            (user) => user.email === email,
          ) ?? null,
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
    parent = {
      id: requestId,
      status: 'UNDER_REVIEW',
      quantity: input.quantity,
    };
    stored = undefined;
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
    const error = {
      error: {
        code: 'CSRF_TOKEN_INVALID',
        message: 'Missing or invalid CSRF token',
        details: {},
      },
    };
    await agent.post(issuePath(requestId)).send(input).expect(403, error);
    await issue({ agent, token: initialToken }).expect(403, error);
    await issue({ agent, token: (await bootstrap()).token }).expect(403, error);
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
    await customer.agent
      .patch(path)
      .set('X-CSRF-Token', customer.token)
      .expect(404);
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

  it('returns one creation and one conflict for concurrent quote submissions', async () => {
    const [first, second] = await Promise.all([login(admin), login(admin)]);
    const results = await Promise.all([issue(first), issue(second)]);
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(results.find(({ status }) => status === 409)?.body.error.code).toBe(
      'INVALID_STATE',
    );
    expect(manager.save).toHaveBeenCalledOnce();
    expect(parent.status).toBe('QUOTED');
  });
});
