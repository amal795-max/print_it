import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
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
import { sessionGuardProviders } from '../../authentication/guards/session-guard.providers.js';
import { AuthenticationController } from '../../authentication/authentication.controller.js';
import { AuthenticationService } from '../../authentication/authentication.service.js';
import { SessionIdentityService } from '../../authentication/session-identity.service.js';
import { UsersService } from '../../users/users.service.js';
import { UserRole } from '../../authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../../config/session.config.js';
import { configureHttp } from '../../http.config.js';
import { FavoritesController } from './favorites.controller.js';
import { FavoritesService } from './favorites.service.js';

describe('Favorites HTTP contract', () => {
  const paths = {
    list: '/api/v1/favorites',
    write: `/api/v1/favorites/products/${randomUUID()}`,
    csrf: '/api/v1/auth/csrf-token',
    login: '/api/v1/auth/login',
  };
  const productId = paths.write.split('/').at(-1);
  const customer = {
    id: randomUUID(),
    email: 'customer@example.test',
    fullName: 'Customer fixture',
    phone: '+15551234567',
    isVerified: true,
    role: UserRole.CUSTOMER,
  };
  const unverified = { ...customer, id: randomUUID(), isVerified: false };
  const admin = { ...customer, id: randomUUID(), role: UserRole.ADMIN };
  const favorites = {
    list: vi.fn((_user: string, page: number, limit: number) => ({
      data: [],
      pagination: { page, limit, total: 0 },
    })),
    add: vi.fn(),
    remove: vi.fn(),
  };
  let app: INestApplication;

  beforeAll(async () => {
    vi.stubEnv('CSRF_DISABLED', 'false');
    const module = await Test.createTestingModule({
      controllers: [FavoritesController, AuthenticationController],
      providers: [
        ...sessionGuardProviders,
        SessionIdentityService,
        {
          provide: UsersService,
          useValue: {
            findById: (id: string) => {
              const account = [customer, unverified, admin].find(
                (candidate) => candidate.id === id,
              );
              return account ? { ...account, credentialVersion: 1 } : null;
            },
          },
        },
        { provide: FavoritesService, useValue: favorites },
        {
          provide: AuthenticationService,
          useValue: {
            login: ({ email }: { email: string }, req: Request) => {
              const sessions = {
                'customer@example.test': customer,
                'pending@example.test': unverified,
                'admin@example.test': admin,
              };
              req.session.credentialVersion = 1;
              req.session.user = sessions[email as keyof typeof sessions];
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
          SESSION_NAME: 'sid',
        }),
      ),
    );
    await configureHttp(app);
    await app.init();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  async function session(email: string) {
    const agent = request.agent(app.getHttpServer());
    const { body } = await agent.get(paths.csrf).expect(200);
    const token: string = body.csrfToken;
    await agent
      .post(paths.login)
      .set('X-CSRF-Token', token)
      .send({ email, password: 'FixtureOnly1!' })
      .expect(200);
    return { agent, token };
  }

  it('permits verified customers and admins and uses only the session owner', async () => {
    const owner = await session('customer@example.test');
    const administrator = await session('admin@example.test');
    await owner.agent
      .get(paths.list)
      .expect(200, {
        data: [],
        pagination: { page: 1, limit: 20, total: 0 },
      })
      .expect('Cache-Control', 'private, no-store');
    await administrator.agent
      .get(`${paths.list}?page=2&limit=3`)
      .expect(200, { data: [], pagination: { page: 2, limit: 3, total: 0 } });
    await owner.agent
      .put(paths.write)
      .set('X-CSRF-Token', owner.token)
      .expect(204, '');
    await administrator.agent
      .delete(paths.write)
      .set('X-CSRF-Token', administrator.token)
      .expect(204, '');
    expect(favorites.list.mock.calls).toEqual([
      [customer.id, 1, 20],
      [admin.id, 2, 3],
    ]);
    expect(favorites.add).toHaveBeenCalledExactlyOnceWith(
      customer.id,
      productId,
    );
    expect(favorites.remove).toHaveBeenCalledExactlyOnceWith(
      admin.id,
      productId,
    );
  });

  it('rejects anonymous and unverified sessions and checks CSRF before authenticated writes', async () => {
    const anonymous = request.agent(app.getHttpServer());
    const pending = await session('pending@example.test');
    await anonymous.get(paths.list).expect(401);
    await pending.agent.get(paths.list).expect(403);
    const { body: csrf } = await pending.agent
      .put(paths.write)
      .type('json')
      .send('{')
      .expect(403);
    expect(csrf.error.code).toBe('CSRF_TOKEN_INVALID');
    const { body: forbidden } = await pending.agent
      .delete(paths.write)
      .set('X-CSRF-Token', pending.token)
      .expect(403);
    expect(forbidden.error.code).toBe('FORBIDDEN');
    const { body } = await anonymous.get(paths.csrf).expect(200);
    await anonymous
      .put(paths.write)
      .set('X-CSRF-Token', body.csrfToken)
      .expect(401);
    expect(favorites.list).not.toHaveBeenCalled();
    expect(favorites.add).not.toHaveBeenCalled();
    expect(favorites.remove).not.toHaveBeenCalled();
  });

  it('returns structured input errors without calling the service', async () => {
    const { agent, token } = await session('customer@example.test');
    const invalid = [
      [agent.get(`${paths.list}?page=2&page=2`), 'page'],
      [agent.get(`${paths.list}?limit=0`), 'limit'],
      [agent.get(`${paths.list}?limit%5B%5D=2`), 'limit[]'],
      [agent.get(`${paths.list}?userId=${admin.id}`), 'userId'],
      [
        agent
          .put('/api/v1/favorites/products/invalid')
          .set('X-CSRF-Token', token),
        'productId',
      ],
      [agent.put(paths.write).set('X-CSRF-Token', token).send({}), 'body'],
      [
        agent
          .put(paths.write)
          .set('X-CSRF-Token', token)
          .type('json')
          .send('{'),
        'body',
      ],
      [
        agent
          .put(paths.write)
          .set('X-CSRF-Token', token)
          .type('form')
          .send({ a: 'b' }),
        'body',
      ],
      [
        agent.delete(paths.write).set('X-CSRF-Token', token).send('unexpected'),
        'body',
      ],
      [
        agent
          .delete(`${paths.write}?userId=${admin.id}`)
          .set('X-CSRF-Token', token),
        'userId',
      ],
    ] as const;
    for (const [invalidRequest, field] of invalid) {
      const { body } = await invalidRequest.expect(400);
      expect(body.error).toEqual({
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: {
          fields: [
            { field, code: expect.any(String), message: expect.any(String) },
          ],
        },
      });
    }
    expect(favorites.list).not.toHaveBeenCalled();
    expect(favorites.add).not.toHaveBeenCalled();
    expect(favorites.remove).not.toHaveBeenCalled();
  });

  it('serves the checked-in Swagger export with all three Favorites operations', async () => {
    const { body } = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);
    const exported: unknown = JSON.parse(
      await readFile(
        new URL('../../../docs/api/swagger.json', import.meta.url),
        'utf8',
      ),
    );
    expect(body).toEqual(exported);
    expect(body.paths['/favorites'].get.operationId).toBe(
      'listFavoriteProducts',
    );
    const writes = body.paths['/favorites/products/{productId}'];
    expect(writes.put.operationId).toBe('addFavoriteProduct');
    expect(writes.delete.operationId).toBe('removeFavoriteProduct');
  });
});
