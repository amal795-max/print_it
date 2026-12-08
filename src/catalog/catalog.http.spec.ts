import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Request } from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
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
import { ProductImage } from '../product-images/product-image.entity.js';
import {
  LocalProductImageStorage,
  ProductImageStorage,
} from '../product-images/product-image.storage.js';
import { ProductImagesController } from '../product-images/product-images.controller.js';
import { ProductImagesService } from '../product-images/product-images.service.js';
import { ProductMediaController } from '../product-images/product-media.controller.js';
import { ProductVariantsController } from '../product-variants/product-variants.controller.js';
import { ProductVariantsService } from '../product-variants/product-variants.service.js';
import { CatalogProductsController } from '../products/catalog-products.controller.js';
import { Product } from '../products/entities/product.entity.js';
import { ProductsController } from '../products/products.controller.js';
import { ProductsService } from '../products/products.service.js';
import {
  AdminCategoriesController,
  CategoriesController,
} from './categories/categories.controller.js';
import { CategoriesService } from './categories/categories.service.js';
import { Category } from './categories/entities/category.entity.js';

describe('Catalog HTTP API', () => {
  const product = { id: randomUUID(), isActive: false };
  const variantId = randomUUID();
  const admin = {
    id: randomUUID(),
    fullName: 'Catalog Admin',
    email: 'admin@example.test',
    phone: '+14155552671',
    role: UserRole.ADMIN,
    isVerified: true,
  };
  const customer = {
    ...admin,
    id: randomUUID(),
    email: 'customer@example.test',
    role: UserRole.CUSTOMER,
  };
  const unverified = {
    ...admin,
    id: randomUUID(),
    email: 'pending@example.test',
    isVerified: false,
  };
  const productsPath = '/api/v1/admin/products';
  const productPath = `${productsPath}/${product.id}`;
  const variantPath = `/api/v1/admin/variants/${variantId}`;
  const categoriesPath = '/api/v1/categories';
  const adminCategoriesPath = '/api/v1/admin/categories';
  const timestamp = new Date('2026-01-01T00:00:00.000Z');
  const activeCategory = {
    id: randomUUID(),
    name: 'Handles',
    slug: 'handles',
    isActive: true,
  };
  const inactiveCategory = {
    id: randomUUID(),
    name: 'Knobs',
    slug: 'knobs',
    isActive: false,
  };
  let adminCredentialVersion = 1;
  let categories: Omit<Category, 'products'>[];
  const catalogProducts = [true, false].map((isActive) => ({
    id: randomUUID(),
    categoryId: activeCategory.id,
    title: isActive ? 'Published handle' : 'Draft handle',
    description: 'Replacement handle',
    isActive,
    images: [],
    variants: [],
  }));
  const productResponses = catalogProducts.map((item) => ({
    ...item,
    startingPrice: null,
  }));
  const findAndCountProducts = vi.fn(
    ({
      skip,
      take,
      where,
    }: {
      skip: number;
      take: number;
      where?: { isActive: boolean }[];
    }) => {
      const matches = where
        ? catalogProducts.filter((item) => item.isActive === where[0].isActive)
        : catalogProducts;
      return [matches.slice(skip, skip + take), matches.length];
    },
  );
  const images = new Map<string, ProductImage>();
  const saveImage = vi.fn(
    (_target: typeof ProductImage, image: ProductImage) => {
      images.set(image.storageKey, image);
      return image;
    },
  );
  const products = { create: vi.fn(), updateProduct: vi.fn() };
  const variants = { create: vi.fn(), update: vi.fn() };
  let app: INestApplication;
  let imageDirectory: string;

  beforeAll(async () => {
    imageDirectory = await mkdtemp(join(tmpdir(), 'print-it-catalog-http-'));
    vi.stubEnv('PUBLIC_MEDIA_BASE_URL', undefined);
    vi.stubEnv('CSRF_DISABLED', undefined);
    const module = await Test.createTestingModule({
      controllers: [
        AuthenticationController,
        CategoriesController,
        AdminCategoriesController,
        CatalogProductsController,
        ProductsController,
        ProductVariantsController,
        ProductImagesController,
        ProductMediaController,
      ],
      providers: [
        ...sessionGuardProviders,
        SessionIdentityService,
        {
          provide: UsersService,
          useValue: {
            findById: (id: string) => {
              const account = [admin, customer, unverified].find(
                (candidate) => candidate.id === id,
              );
              return account
                ? {
                    ...account,
                    credentialVersion:
                      id === admin.id ? adminCredentialVersion : 1,
                  }
                : null;
            },
          },
        },
        {
          provide: AuthenticationService,
          useValue: {
            login: ({ email }: { email: string }, req: Request) => {
              req.session.credentialVersion = 1;
              req.session.user = [admin, customer, unverified].find(
                (user) => user.email === email,
              );
            },
          },
        },
        ProductsService,
        CategoriesService,
        { provide: ProductVariantsService, useValue: variants },
        { provide: ProductImagesService, useClass: ProductImagesService },
        {
          provide: ProductImageStorage,
          useValue: new LocalProductImageStorage(imageDirectory),
        },
        {
          provide: getRepositoryToken(Product),
          useValue: {
            findOne: ({ where }: { where: { id: string; isActive?: boolean } }) =>
              where.isActive === undefined
                ? product
                : catalogProducts.find(
                    (item) =>
                      item.id === where.id && item.isActive === where.isActive,
                  ) ?? null,
            findAndCount: findAndCountProducts,
          },
        },
        {
          provide: getRepositoryToken(Category),
          useValue: {
            find: ({ where }: { where?: { isActive: boolean } }) =>
              categories.filter(
                (category) => !where || category.isActive === where.isActive,
              ),
            findOne: ({ where }: { where: { id?: string; slug?: string } }) =>
              categories.find(
                (category) =>
                  category.id === where.id || category.slug === where.slug,
              ) ?? null,
            create: (data: Partial<Category>) => ({
              id: randomUUID(),
              createdAt: timestamp,
              ...data,
            }),
            save: (category: (typeof categories)[number]) => {
              if (!categories.includes(category)) categories.push(category);
              return category;
            },
          },
        },
        {
          provide: getRepositoryToken(ProductImage),
          useValue: {
            create: (data: Partial<ProductImage>) =>
              Object.assign(new ProductImage(), data, { id: randomUUID() }),
            manager: {
              transaction: (
                work: (manager: { save: typeof saveImage }) => unknown,
              ) => work({ save: saveImage }),
            },
            findOne: ({ where }: { where: Partial<ProductImage> }) => {
              if (where.storageKey) {
                const image = images.get(where.storageKey);
                return image
                  ? Object.assign(new ProductImage(), image, { product })
                  : null;
              }
              return (
                [...images.values()].find(
                  (image) =>
                    image.id === where.id &&
                    image.productId === where.productId,
                ) ?? null
              );
            },
            remove: (image: ProductImage) => images.delete(image.storageKey),
          },
        },
      ],
    }).compile();
    const productsService = module.get(ProductsService);
    vi.spyOn(productsService, 'create').mockImplementation(products.create);
    vi.spyOn(productsService, 'updateProduct').mockImplementation(
      products.updateProduct,
    );
    app = module.createNestApplication({ logger: false });
    app.use(helmet());
    app.use(
      await createSessionMiddleware(
        new ConfigService({
          NODE_ENV: 'test',
          SESSION_STORE: 'memory',
          SESSION_SECRET: 'catalog-http-test-only',
        }),
      ),
    );
    await configureHttp(app);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await rm(imageDirectory, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  beforeEach(() => {
    categories = [activeCategory, inactiveCategory].map((category) => ({
      ...category,
      createdAt: timestamp,
      updatedAt: timestamp,
    }));
  });

  async function signIn(user = admin) {
    const agent = request.agent(app.getHttpServer());
    const {
      body: { csrfToken },
    } = await agent.get('/api/v1/auth/csrf-token').expect(200);
    await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send({ email: user.email, password: 'CatalogFixture1!' })
      .expect(200);
    return { agent, csrfToken };
  }

  async function stagedUploads() {
    return (await readdir(tmpdir())).filter((name) =>
      name.startsWith('print-it-image-upload-'),
    );
  }

  it('lets anonymous clients list and read published products while hiding drafts', async () => {
    const client = request(app.getHttpServer());
    const path = '/api/v1/products';
    const [published, draft] = catalogProducts;
    const { body } = await client.get(path).expect(200);
    expect(body.data).toMatchObject([{ id: published.id }]);
    await client.get(`${path}/${published.id}`).expect(200);
    await client.get(`${path}/${draft.id}`).expect(404);
  });

  it('paginates all admin products with defaults, a stable order, and a decimal-string total', async () => {
    const { agent } = await signIn();
    await agent.get(productsPath).expect(200, {
      data: productResponses,
      pagination: { page: 1, limit: 20, total: '2.00' },
    });
    await agent.get(`${productsPath}?page=2&limit=1`).expect(200, {
      data: [productResponses[1]],
      pagination: { page: 2, limit: 1, total: '2.00' },
    });
    expect(findAndCountProducts).toHaveBeenLastCalledWith({
      relationLoadStrategy: 'query',
      relations: { variants: true, images: true },
      order: { createdAt: 'DESC', id: 'ASC' },
      skip: 1,
      take: 1,
    });
    await agent.get(`${productsPath}?page=3&limit=1`).expect(200, {
      data: [],
      pagination: { page: 3, limit: 1, total: '2.00' },
    });
    await agent.get(`${productsPath}?limit=100`).expect(200, {
      data: productResponses,
      pagination: { page: 1, limit: 100, total: '2.00' },
    });
  });

  it('advertises keyed draft creation and accepts a version-8 key only from an authenticated admin', async () => {
    const { agent } = await signIn();
    const { body: { csrfToken } } = await agent.get('/api/v1/auth/csrf-token').expect(200);
    const id = '9d217979-9036-84ed-b12c-44f095e89470';
    const payload = { title: 'حامل صغير', description: 'حامل مطبوع لحفظ القطع الصغيرة.' };

    await agent.get(productsPath).expect('X-Catalog-Product-Idempotency', 'uuid-v8');
    await agent.post(productsPath).set('Idempotency-Key', id).send(payload).expect(403);
    await agent.post(productsPath).set('X-CSRF-Token', csrfToken)
      .set('Idempotency-Key', randomUUID()).send(payload).expect(400);
    await agent.post(productsPath).set('X-CSRF-Token', csrfToken)
      .set('Idempotency-Key', id).send(payload).expect(201);
    expect(products.create).toHaveBeenLastCalledWith(expect.objectContaining(payload), id);
    products.create.mockClear();
  });

  it('rejects invalid admin product pagination with field-level errors', async () => {
    const { agent } = await signIn();
    const queries = [
      ['page=0', 'page'],
      ['page=1.5', 'page'],
      ['page=1&page=2', 'page'],
      ['limit=', 'limit'],
      ['limit=0', 'limit'],
      ['limit=101', 'limit'],
      ['limit=invalid', 'limit'],
      ['isActive=true', 'isActive'],
    ];
    const queryCount = findAndCountProducts.mock.calls.length;
    for (const [query, field] of queries) {
      const { body } = await agent.get(`${productsPath}?${query}`).expect(400);
      expect(body.error).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: {
          fields: expect.arrayContaining([expect.objectContaining({ field })]),
        },
      });
    }
    expect(findAndCountProducts).toHaveBeenCalledTimes(queryCount);
  });

  it('wraps the public active categories and the full admin list', async () => {
    const client = request(app.getHttpServer());
    await client.get(categoriesPath).expect(200, { data: [activeCategory] });
    await client.get(`${categoriesPath}?activeOnly=false`).expect(200, {
      data: [activeCategory],
    });
    const { agent } = await signIn();
    await agent.get(adminCategoriesPath).expect(200, {
      data: [activeCategory, inactiveCategory],
    });
  });

  it('requires a verified admin session on both admin lists and category write paths', async () => {
    const anonymous = request.agent(app.getHttpServer());
    const {
      body: { csrfToken },
    } = await anonymous.get('/api/v1/auth/csrf-token').expect(200);
    const callers = [
      { agent: anonymous, csrfToken, status: 401 },
      { ...(await signIn(customer)), status: 403 },
      { ...(await signIn(unverified)), status: 403 },
    ];
    for (const { agent, csrfToken, status } of callers) {
      await agent.get(productsPath).expect(status);
      await agent.get(adminCategoriesPath).expect(status);
      for (const path of [categoriesPath, adminCategoriesPath]) {
        await agent.post(path).set('X-CSRF-Token', csrfToken).expect(status);
        await agent
          .patch(`${path}/${activeCategory.id}`)
          .set('X-CSRF-Token', csrfToken)
          .expect(status);
      }
    }
    const { agent } = await signIn();
    for (const path of [categoriesPath, adminCategoriesPath]) {
      await agent.post(path).expect(403);
      await agent.patch(`${path}/${activeCategory.id}`).expect(403);
    }
  });

  it('creates and disables categories through canonical writes and keeps the legacy writes and detail', async () => {
    const { agent, csrfToken } = await signIn();
    const payload = { name: 'Clips', slug: 'clips' };
    const { body: created } = await agent
      .post(adminCategoriesPath)
      .set('X-CSRF-Token', csrfToken)
      .send(payload)
      .expect(201);
    expect(created).toEqual({
      id: expect.any(String),
      ...payload,
      isActive: true,
    });
    await agent
      .patch(`${adminCategoriesPath}/${created.id}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ isActive: false })
      .expect(200, { ...created, isActive: false });
    await agent.get(categoriesPath).expect(200, { data: [activeCategory] });

    const legacyPayload = { name: 'Brackets', slug: 'brackets' };
    const { body: legacy } = await agent
      .post(categoriesPath)
      .set('X-CSRF-Token', csrfToken)
      .send(legacyPayload)
      .expect(201);
    expect(legacy).toEqual({
      id: expect.any(String),
      ...legacyPayload,
      isActive: true,
      createdAt: timestamp.toISOString(),
      updatedAt: expect.any(String),
    });
    const { body: legacyUpdated } = await agent
      .patch(`${categoriesPath}/${legacy.id}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ isActive: false })
      .expect(200);
    expect(legacyUpdated).toEqual({
      ...legacy,
      isActive: false,
      updatedAt: expect.any(String),
    });
    await agent
      .get(`${categoriesPath}/${legacy.id}`)
      .expect(200, legacyUpdated);
  });

  it('rejects invalid canonical category writes and reports conflicts and missing categories', async () => {
    const { agent, csrfToken } = await signIn();
    const path = `${adminCategoriesPath}/${activeCategory.id}`;
    for (const payload of [
      {},
      { isActive: null },
      { name: null },
      { slug: null },
      { unknown: true },
    ]) {
      await agent
        .patch(path)
        .set('X-CSRF-Token', csrfToken)
        .send(payload)
        .expect(400);
    }
    await agent
      .post(adminCategoriesPath)
      .set('X-CSRF-Token', csrfToken)
      .send({ name: 'Clips', slug: 'valid-slug', isActive: null })
      .expect(400);
    await agent
      .post(adminCategoriesPath)
      .set('X-CSRF-Token', csrfToken)
      .send({ name: 'Duplicate', slug: activeCategory.slug })
      .expect(409);
    await agent
      .patch(`${adminCategoriesPath}/${randomUUID()}`)
      .set('X-CSRF-Token', csrfToken)
      .send({ isActive: false })
      .expect(404);
  });

  it('serves the upload URL to verified admins and makes it public only while published', async () => {
    const { agent, csrfToken } = await signIn();
    const stagedBefore = await stagedUploads();
    const png = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'black' },
    })
      .png()
      .toBuffer();
    const { body: image } = await agent
      .post(`${productPath}/images`)
      .set('X-CSRF-Token', csrfToken)
      .field('sortOrder', '0')
      .attach('image', png, {
        filename: 'catalog.png',
        contentType: 'image/png',
      })
      .expect(201);
    expect(image.url).toMatch(/^\/media\/[\da-f-]+\.png$/);
    expect(await stagedUploads()).toEqual(stagedBefore);

    const publicClient = request(app.getHttpServer());
    const hidden = await publicClient.get(image.url).expect(404);
    for (const caller of [customer, unverified]) {
      const session = await signIn(caller);
      await session.agent.get(image.url).expect(404, hidden.body);
    }
    const draft = await agent
      .get(image.url)
      .expect(200)
      .expect('Content-Type', 'image/png')
      .expect('Content-Length', String(png.length))
      .expect('Cache-Control', 'private, no-store')
      .expect('X-Content-Type-Options', 'nosniff');
    expect(draft.body).toEqual(png);
    adminCredentialVersion++;
    try {
      await agent.get(image.url).expect(404, hidden.body);
    } finally {
      adminCredentialVersion--;
    }

    product.isActive = true;
    const published = await publicClient
      .get(image.url)
      .expect(200)
      .expect('Content-Type', 'image/png')
      .expect('Cross-Origin-Resource-Policy', 'cross-origin');
    expect(published.body).toEqual(png);
    product.isActive = false;
    await publicClient.get(image.url).expect(404, hidden.body);

    await agent
      .delete(`${productPath}/images/${image.id}`)
      .set('X-CSRF-Token', csrfToken)
      .expect(204);
    await agent.get(image.url).expect(404, hidden.body);
    await expect(
      stat(join(imageDirectory, image.url.slice('/media/'.length))),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('cleans staging on malformed, oversized, invalid, and failed uploads', async () => {
    const { agent, csrfToken } = await signIn();
    const stagedBefore = await stagedUploads();
    const storedBefore = await readdir(imageDirectory);
    const png = await sharp({
      create: { width: 2, height: 2, channels: 3, background: 'black' },
    }).png().toBuffer();
    const upload = (path = productPath) =>
      agent.post(`${path}/images`).set('X-CSRF-Token', csrfToken);
    const imageOptions = { filename: 'catalog.png', contentType: 'image/png' };

    await upload()
      .attach('image', Buffer.from('fake image'), imageOptions)
      .expect(415);
    await upload()
      .attach('image', Buffer.alloc(10 * 1024 * 1024 + 1), imageOptions)
      .expect(413);
    await upload()
      .attach('image', png, imageOptions)
      .attach('unexpected', png, imageOptions)
      .expect(400);
    await upload()
      .field('sortOrder', 'bad')
      .attach('image', png, imageOptions)
      .expect(400);
    await upload('/api/v1/admin/products/invalid')
      .attach('image', png, imageOptions)
      .expect(400);
    saveImage.mockImplementationOnce(() => {
      throw new Error('fixture metadata failure');
    });
    await upload()
      .field('sortOrder', '0')
      .attach('image', png, imageOptions)
      .expect(500);
    expect(await stagedUploads()).toEqual(stagedBefore);
    expect(await readdir(imageDirectory)).toEqual(storedBefore);
  });

  it('rejects encoded traversal and files without image metadata', async () => {
    const key = randomUUID();
    await writeFile(
      join(imageDirectory, key),
      Buffer.from('89504e470d0a1a0a', 'hex'),
    );
    const { agent } = await signIn();
    await agent.get(`/media/${key}`).expect(404);
    await agent.get('/media/..%2Fprivate-file').expect(404);
    await agent.get('/media/%00').expect(404);
  });

  it('rejects null Product and Variant fields with structured validation errors', async () => {
    const { agent, csrfToken } = await signIn();
    const productFields = ['title', 'description', 'isActive'];
    const variantFields = [
      'sku',
      'material',
      'color',
      'price',
      'fulfillmentMode',
      'stockQuantity',
      'isActive',
    ];
    for (const [path, fields] of [
      [productPath, productFields],
      [variantPath, variantFields],
    ] as const) {
      const { body } = await agent
        .patch(path)
        .set('X-CSRF-Token', csrfToken)
        .send(Object.fromEntries(fields.map((field) => [field, null])))
        .expect(400);
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(
        new Set(
          body.error.details.fields.map(
            ({ field }: { field: string }) => field,
          ),
        ),
      ).toEqual(new Set(fields));
    }
    expect(products.updateProduct).not.toHaveBeenCalled();
    expect(variants.update).not.toHaveBeenCalled();

    await agent
      .post('/api/v1/admin/products')
      .set('X-CSRF-Token', csrfToken)
      .send({
        title: 'Catalog product',
        description: 'Catalog product description',
        isActive: null,
      })
      .expect(400);
    await agent
      .post(`${productPath}/variants`)
      .set('X-CSRF-Token', csrfToken)
      .send({
        sku: 'SKU123',
        color: 'Black',
        material: 'PETG',
        price: '100.00',
        fulfillmentMode: 'IN_STOCK',
        stockQuantity: null,
        isActive: null,
      })
      .expect(400);
    expect(products.create).not.toHaveBeenCalled();
    expect(variants.create).not.toHaveBeenCalled();
  });

  it('preserves explicit null for the nullable Product and Variant fields', async () => {
    const { agent, csrfToken } = await signIn();
    await agent
      .patch(productPath)
      .set('X-CSRF-Token', csrfToken)
      .send({ categoryId: null })
      .expect(200);
    expect(products.updateProduct).toHaveBeenCalledWith(
      product.id,
      expect.objectContaining({ categoryId: null }),
    );
    const nullableVariant = { unitCost: null, estimatedProductionDays: null };
    await agent
      .patch(variantPath)
      .set('X-CSRF-Token', csrfToken)
      .send(nullableVariant)
      .expect(200);
    expect(variants.update).toHaveBeenCalledWith(
      variantId,
      expect.objectContaining(nullableVariant),
    );
  });
});
