import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Request } from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AuthenticationController } from '../authentication/authentication.controller.js';
import { AuthenticationService } from '../authentication/authentication.service.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { createSessionMiddleware } from '../config/session.config.js';
import { configureHttp } from '../http.config.js';
import { ProductImage } from '../product-images/product-image.entity.js';
import {
  createLocalProductImageStorage,
  PRODUCT_IMAGE_UPLOAD_DIR,
  ProductImageStorage,
} from '../product-images/product-image.storage.js';
import { ProductImagesController } from '../product-images/product-images.controller.js';
import { ProductImagesService } from '../product-images/product-images.service.js';
import { ProductMediaController } from '../product-images/product-media.controller.js';
import { ProductVariantsController } from '../product-variants/product-variants.controller.js';
import { ProductVariantsService } from '../product-variants/product-variants.service.js';
import { Product } from '../products/entities/product.entity.js';
import { ProductsController } from '../products/products.controller.js';
import { ProductsService } from '../products/products.service.js';

vi.mock(
  import('../product-images/product-image.storage.js'),
  async (original) => {
    const storage = await original();
    const { mkdtemp } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const directory = await mkdtemp(join(tmpdir(), 'print-it-catalog-http-'));
    return {
      ...storage,
      PRODUCT_IMAGE_UPLOAD_DIR: directory,
      productImageMulterOptions: storage
        .createLocalProductImageStorage(directory)
        .createMulterOptions(),
    };
  },
);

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
    email: 'customer@example.test',
    role: UserRole.CUSTOMER,
  };
  const unverified = {
    ...admin,
    email: 'pending@example.test',
    isVerified: false,
  };
  const productPath = `/api/v1/admin/products/${product.id}`;
  const variantPath = `/api/v1/admin/variants/${variantId}`;
  const images = new Map<string, ProductImage>();
  const products = { create: vi.fn(), updateProduct: vi.fn() };
  const variants = { create: vi.fn(), update: vi.fn() };
  let app: INestApplication;

  beforeAll(async () => {
    vi.stubEnv('PUBLIC_MEDIA_BASE_URL', undefined);
    const module = await Test.createTestingModule({
      controllers: [
        AuthenticationController,
        ProductsController,
        ProductVariantsController,
        ProductImagesController,
        ProductMediaController,
      ],
      providers: [
        {
          provide: AuthenticationService,
          useValue: {
            login: ({ email }: { email: string }, req: Request) => {
              req.session.user = [admin, customer, unverified].find(
                (user) => user.email === email,
              );
            },
          },
        },
        { provide: ProductsService, useValue: products },
        { provide: ProductVariantsService, useValue: variants },
        { provide: ProductImagesService, useClass: ProductImagesService },
        {
          provide: ProductImageStorage,
          useValue: createLocalProductImageStorage(PRODUCT_IMAGE_UPLOAD_DIR),
        },
        {
          provide: getRepositoryToken(Product),
          useValue: { findOne: () => product },
        },
        {
          provide: getRepositoryToken(ProductImage),
          useValue: {
            create: (data: Partial<ProductImage>) =>
              Object.assign(new ProductImage(), data, { id: randomUUID() }),
            save: (image: ProductImage) => {
              images.set(image.storageKey, image);
              return image;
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
    await rm(PRODUCT_IMAGE_UPLOAD_DIR, { recursive: true, force: true });
    vi.unstubAllEnvs();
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

  it('serves the upload URL to verified admins and makes it public only while published', async () => {
    const { agent, csrfToken } = await signIn();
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
    expect(image.url).toMatch(/^\/media\/[\da-f-]+$/);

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
      stat(join(PRODUCT_IMAGE_UPLOAD_DIR, image.url.slice('/media/'.length))),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects encoded traversal and files without image metadata', async () => {
    const key = randomUUID();
    await writeFile(
      join(PRODUCT_IMAGE_UPLOAD_DIR, key),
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
