/// <reference types="vite/client" />

import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { UserFavoriteProduct } from '../src/catalog/user-favorite-product.entity.js';
import { createSessionMiddleware } from '../src/config/session.config.js';
import { configureHttp } from '../src/http.config.js';
import { ProductImage } from '../src/product-images/product-image.entity.js';
import { ProductVariant } from '../src/product-variants/product-variant.entity.js';
import { Product } from '../src/products/entities/product.entity.js';
import { User } from '../src/users/user.entity.js';
import { hashUserPassword } from '../src/users/user-password.js';

const migrations = Object.values(
  import.meta.glob<Record<string, new () => object>>(
    '../src/database/migrations/*.ts',
    { eager: true },
  ),
).flatMap(Object.values);
const favoritesPath = '/api/v1/favorites';
const productPath = (id: string) => `${favoritesPath}/products/${id}`;
const csrfPath = '/api/v1/auth/csrf-token';
const loginPath = '/api/v1/auth/login';
const password = randomUUID();

describe('Favorites with migrated PostgreSQL', () => {
  let maintenance: DataSource | undefined;
  let database: string | undefined;
  let app: INestApplication | undefined;
  let dataSource: DataSource;
  let passwordHash: string;
  let fixtureNumber = 0;

  beforeAll(async () => {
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
      expect(
        applied.some(
          ({ name }) => name === 'CreateUserFavoriteProducts1795824004000',
        ),
      ).toBe(true);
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
    vi.stubEnv('PUBLIC_MEDIA_BASE_URL', 'https://catalog.example.test/media');
    vi.stubEnv('SMTP_HOST', '127.0.0.1');
    vi.stubEnv('SMTP_PORT', '1');
    vi.stubEnv('SMTP_USER', undefined);
    vi.stubEnv('SMTP_PASS', undefined);

    // Load AppModule only after setting the test configuration.
    const { AppModule } = await import('../src/app.module.js');
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ logger: false });
    const config = app.get(ConfigService);
    app.use(helmet());
    app.use(await createSessionMiddleware(config));
    await configureHttp(app, config.get<string>('FRONTEND_URL'));
    await app.listen(0, postgres.host);
    dataSource = app.get(DataSource);
    passwordHash = await hashUserPassword(password);
  }, 45_000);

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      try {
        if (database) await maintenance?.query(`DROP DATABASE "${database}"`);
      } finally {
        if (maintenance?.isInitialized) await maintenance.destroy();
        vi.unstubAllEnvs();
      }
    }
  });

  function client() {
    if (!app) throw new Error('The Nest application is not running');
    return request.agent(app.getHttpServer());
  }

  async function seedUser(role = UserRole.CUSTOMER, isVerified = true) {
    fixtureNumber += 1;
    return dataSource.getRepository(User).save({
      email: `favorites-${fixtureNumber}@example.test`,
      fullName: 'Favorites fixture',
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

  function seedProduct(isActive: boolean) {
    return dataSource.getRepository(Product).save({
      title: `Fixture product ${randomUUID()}`,
      description: 'Replacement part used in the Favorites suite',
      categoryId: null,
      isActive,
    });
  }

  it('requires authentication, verified login, and a matching post-login CSRF token', async () => {
    const anonymous = client();
    const path = productPath(randomUUID());
    await anonymous.get(favoritesPath).expect(401);
    const { body: anonymousCsrfError } = await anonymous.put(path).expect(403);
    expect(anonymousCsrfError.error.code).toBe('CSRF_TOKEN_INVALID');
    const { body: bootstrap } = await anonymous.get(csrfPath).expect(200);
    const { body: unauthorized } = await anonymous
      .delete(path)
      .set('X-CSRF-Token', bootstrap.csrfToken)
      .expect(401);
    expect(unauthorized.error.code).toBe('UNAUTHORIZED');

    const unverified = await seedUser(UserRole.CUSTOMER, false);
    const { body: blockedLogin } = await anonymous
      .post(loginPath)
      .set('X-CSRF-Token', bootstrap.csrfToken)
      .send({ email: unverified.email, password })
      .expect(403);
    expect(blockedLogin.error.code).toBe('EMAIL_NOT_VERIFIED');
    await anonymous.get(favoritesPath).expect(401);

    const { agent, token, anonymousToken } = await signIn(await seedUser());
    await agent.put(path).set('X-CSRF-Token', anonymousToken).expect(403);
    await agent.put(path).set('X-CSRF-Token', bootstrap.csrfToken).expect(403);
    await agent.delete(path).set('X-CSRF-Token', token).expect(204);
    await agent
      .post('/api/v1/auth/logout')
      .set('X-CSRF-Token', token)
      .expect(204);
    await agent.get(favoritesPath).expect(401);
  });

  it('rejects invalid IDs, query parameters, and bodies before persisting a favorite', async () => {
    const user = await seedUser();
    const { agent, token } = await signIn(user);
    const path = productPath((await seedProduct(true)).id);
    const invalidRequests = [
      agent.get(`${favoritesPath}?page=1&page=2`),
      agent.get(`${favoritesPath}?limit=101`),
      agent.get(`${favoritesPath}?page=1.5`),
      agent.get(`${favoritesPath}?userId=${user.id}`),
      agent.put(productPath('invalid-id')).set('X-CSRF-Token', token),
      agent.put(path).set('X-CSRF-Token', token).send({}),
      agent.delete(path).set('X-CSRF-Token', token).send('unexpected'),
      agent.delete(`${path}?page=1`).set('X-CSRF-Token', token),
    ];
    for (const invalid of invalidRequests) {
      const { body } = await invalid.expect(400);
      expect(body.error).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: {
          fields: [expect.objectContaining({ field: expect.any(String) })],
        },
      });
    }
    await expect(
      dataSource
        .getRepository(UserFavoriteProduct)
        .countBy({ userId: user.id }),
    ).resolves.toBe(0);
  });

  it('persists concurrent and repeated adds once and isolates customer and admin favorites', async () => {
    const user = await seedUser();
    const admin = await seedUser(UserRole.ADMIN);
    const customer = await signIn(user);
    const other = await signIn(admin);
    const product = await seedProduct(true);
    const path = productPath(product.id);
    const favorites = dataSource.getRepository(UserFavoriteProduct);
    const ownerKey = { userId: user.id, productId: product.id };

    await Promise.all(
      Array.from({ length: 4 }, () =>
        customer.agent
          .put(path)
          .set('X-CSRF-Token', customer.token)
          .expect(204, ''),
      ),
    );
    const [saved] = await favorites.findBy(ownerKey);
    await expect(favorites.countBy(ownerKey)).resolves.toBe(1);
    await customer.agent
      .put(path)
      .set('X-CSRF-Token', customer.token)
      .expect(204, '');
    await expect(favorites.findOneByOrFail(ownerKey)).resolves.toEqual(saved);

    await other.agent.get(favoritesPath).expect(200, {
      data: [],
      pagination: { page: 1, limit: 20, total: 0 },
    });
    await other.agent
      .delete(path)
      .set('X-CSRF-Token', other.token)
      .expect(204, '');
    await expect(favorites.countBy(ownerKey)).resolves.toBe(1);
    await other.agent
      .put(path)
      .set('X-CSRF-Token', other.token)
      .expect(204, '');
    const { body } = await other.agent.get(favoritesPath).expect(200);
    expect(body.data.map((item: Product) => item.id)).toEqual([product.id]);
    await customer.agent
      .delete(path)
      .set('X-CSRF-Token', customer.token)
      .expect(204, '');
    await customer.agent
      .delete(path)
      .set('X-CSRF-Token', customer.token)
      .expect(204, '');
    await expect(
      favorites.findBy({ productId: product.id }),
    ).resolves.toMatchObject([{ userId: admin.id, productId: product.id }]);
  });

  it('returns ordered active products, accurate page totals, and the public catalog fields', async () => {
    const user = await seedUser();
    const { agent, token } = await signIn(user);
    const products = dataSource.getRepository(Product);
    const favorites = dataSource.getRepository(UserFavoriteProduct);
    const preferred = await seedProduct(true);
    const tied = [await seedProduct(true), await seedProduct(true)].sort(
      (a, b) => a.id.localeCompare(b.id),
    );
    const hidden = await seedProduct(false);
    for (const id of [hidden.id, randomUUID()]) {
      const { body } = await agent
        .put(productPath(id))
        .set('X-CSRF-Token', token)
        .expect(404);
      expect(body.error.code).toBe('NOT_FOUND');
    }

    for (const product of [preferred, ...tied]) {
      await agent
        .put(productPath(product.id))
        .set('X-CSRF-Token', token)
        .expect(204);
    }
    await favorites.update(
      { userId: user.id },
      { createdAt: new Date('2026-01-01T00:00:00Z') },
    );
    await favorites.update(
      { userId: user.id, productId: preferred.id },
      {
        createdAt: new Date('2026-01-02T00:00:00Z'),
      },
    );
    await products.update(tied[1].id, { isActive: false });
    const hiddenPath = productPath(tied[1].id);
    await agent.put(hiddenPath).set('X-CSRF-Token', token).expect(404);
    await expect(favorites.countBy({ userId: user.id })).resolves.toBe(3);

    const images = await dataSource.getRepository(ProductImage).save(
      [2, 1].map((sortOrder) => ({
        productId: preferred.id,
        sortOrder,
        storageKey: `${randomUUID()}.webp`,
        altText: null,
      })),
    );
    const variants = await dataSource.getRepository(ProductVariant).save(
      [
        { color: 'Black', price: '9.99', stockQuantity: 0, isActive: true },
        { color: 'White', price: '1.00', stockQuantity: 100, isActive: false },
        { color: 'Blue', price: '10.05', stockQuantity: 3, isActive: true },
        { color: 'Red', price: '100.00', stockQuantity: 3, isActive: true },
      ].map((variant) => ({
        ...variant,
        productId: preferred.id,
        sku: randomUUID(),
        material: 'PETG',
        unitCost: '0.50',
        fulfillmentMode: 'IN_STOCK' as const,
      })),
    );

    const { body: firstPage } = await agent
      .get(`${favoritesPath}?limit=1`)
      .expect(200);
    expect(firstPage.pagination).toEqual({ page: 1, limit: 1, total: 2 });
    expect(firstPage.data).toHaveLength(1);
    expect(firstPage.data[0]).toEqual({
      id: preferred.id,
      categoryId: null,
      title: preferred.title,
      description: preferred.description,
      isActive: true,
      startingPrice: '10.05',
      images: [images[1], images[0]].map((image) => ({
        id: image.id,
        sortOrder: image.sortOrder,
        altText: null,
        url: `https://catalog.example.test/media/${image.storageKey}`,
      })),
      variants: expect.arrayContaining(
        variants.map((variant) => ({
          id: variant.id,
          productId: preferred.id,
          sku: variant.sku,
          material: variant.material,
          color: variant.color,
          price: variant.price,
          currency: 'SYP',
          fulfillmentMode: 'IN_STOCK',
          stockQuantity: variant.stockQuantity,
          estimatedProductionDays: null,
          isActive: variant.isActive,
          isAvailable: variant.isActive && variant.stockQuantity > 0,
        })),
      ),
    });
    expect(firstPage.data[0].variants).toHaveLength(variants.length);

    const { body: secondPage } = await agent
      .get(`${favoritesPath}?page=2&limit=1`)
      .expect(200);
    expect(secondPage.data.map((item: Product) => item.id)).toEqual([
      tied[0].id,
    ]);
    await agent
      .get(`${favoritesPath}?page=9007199254740991&limit=100`)
      .expect(200, {
        data: [],
        pagination: { page: Number.MAX_SAFE_INTEGER, limit: 100, total: 2 },
      });

    await products.update(tied[1].id, { isActive: true });
    const { body: reactivated } = await agent.get(favoritesPath).expect(200);
    expect(reactivated.data.map((item: Product) => item.id)).toEqual([
      preferred.id,
      tied[0].id,
      tied[1].id,
    ]);
    expect(reactivated.pagination.total).toBe(3);

    await products.update(tied[1].id, { isActive: false });
    await agent.delete(hiddenPath).set('X-CSRF-Token', token).expect(204, '');
    await expect(
      favorites.countBy({ userId: user.id, productId: tied[1].id }),
    ).resolves.toBe(0);
  });
});
