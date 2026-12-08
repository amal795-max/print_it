import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateProductVariantDto } from '../src/product-variants/dto/create-product-variant.dto.js';
import { CreateProductDto } from '../src/products/dto/create-product.dto.js';
import { AdminCreateCategoryDto } from '../src/catalog/categories/dto/create-category.dto.js';
// @ts-expect-error The standalone Node CLI uses JavaScript modules.
import { categories, productId, products } from '../demo/catalog-v2/data.mjs';
// @ts-expect-error The standalone Node CLI uses JavaScript modules.
import * as catalogAssets from '../demo/catalog-v2/assets.mjs';
// @ts-expect-error The standalone Node CLI uses JavaScript modules.
import { options, run } from '../demo/seed-catalog-v2.mjs';

const env = {
  PRINT_IT_ADMIN_EMAIL: 'operator@example.test',
  PRINT_IT_ADMIN_PASSWORD: 'fixture',
};
type Variant = {
  sku: string;
  fulfillmentMode: string;
  stockQuantity: number;
  isActive: boolean;
  price: string;
};
type Product = CreateProductDto & {
  id: string;
  isActive: boolean;
  variants: Variant[];
  images: { id: string; url: string; altText: string }[];
};
type Category = { id: string; name: string; slug: string; isActive: boolean };

function mockCatalog(existing: Product[] = [], capability = true) {
  const knownCategories: Category[] = [];
  const files = new Map<string, Uint8Array>();
  const writes: string[] = [];
  const pages: number[] = [];
  const interruption = new Set<string>();
  const responseAfterWrite = (kind: string, body: unknown) =>
    interruption.delete(kind)
      ? new Response(null, { status: 503 })
      : Response.json(body);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL, init: RequestInit) => {
      const request = new Request(input, init);
      const path = input.pathname.replace(/^\/api\/v1/, '');
      const { method } = request;
      expect(input.origin).toBe('http://localhost:3002');
      if (path === '/auth/csrf-token') {
        return Response.json(
          { csrfToken: 'token' },
          {
            headers: { 'Set-Cookie': 'sid=fixture; Path=/; HttpOnly' },
          },
        );
      }
      if (path === '/auth/login') {
        return Response.json({ user: { role: 'ADMIN', isVerified: true } });
      }

      if (path.startsWith('/media/')) {
        const product = existing.find((entry) =>
          entry.images.some(({ url }) => url === path),
        );
        expect(request.headers.get('cookie')).toBe(
          product?.isActive ? null : 'sid=fixture',
        );
        const bytes = files.get(path);
        return bytes
          ? new Response(Uint8Array.from(bytes), {
              headers: { 'Content-Type': 'image/webp' },
            })
          : new Response(null, { status: 404 });
      }

      expect(request.headers.get('cookie')).toBe('sid=fixture');
      if (method !== 'GET') {
        writes.push(`${method} ${path}`);
        expect(request.headers.get('x-csrf-token')).toBe('token');
      }
      if (path === '/admin/categories') {
        if (method === 'GET') return Response.json({ data: knownCategories });
        const saved = {
          ...(await request.json()),
          id: randomUUID(),
          isActive: true,
        };
        knownCategories.push(saved);
        return responseAfterWrite('category', saved);
      }
      if (path === '/admin/products') {
        if (method === 'GET') {
          const page = Number(input.searchParams.get('page'));
          const limit = Number(input.searchParams.get('limit'));
          pages.push(page);
          return Response.json(
            {
              data: existing.slice((page - 1) * limit, page * limit),
              pagination: { page, limit, total: existing.length.toFixed(2) },
            },
            capability
              ? { headers: { 'X-Catalog-Product-Idempotency': 'uuid-v8' } }
              : {},
          );
        }
        const dto = await request.json();
        const definition = products.find(
          ({ title }: Product) => title === dto.title,
        );
        const id = request.headers.get('idempotency-key');
        expect(id).toBe(productId(definition.key));
        expect(dto).toEqual({
          title: definition.title,
          description: definition.description,
          categoryId: knownCategories.find(
            (category) => category.slug === definition.categorySlug,
          )?.id,
        });
        expect(existing.some((entry) => entry.id === id)).toBe(false);
        const product = {
          ...dto,
          id,
          isActive: false,
          variants: [],
          images: [],
        };
        existing.push(product);
        return responseAfterWrite('draft', product);
      }

      const [, id, action] =
        path.match(/^\/admin\/products\/([^/]+)(?:\/(.+))?$/) ?? [];
      const product = existing.find((entry) => entry.id === id)!;
      if (action === 'variants') {
        const variant = { ...(await request.json()), isActive: true };
        expect(variant.fulfillmentMode).toBe('IN_STOCK');
        expect(product.variants.some(({ sku }) => sku === variant.sku)).toBe(
          false,
        );
        product.variants.push(variant);
        return responseAfterWrite('variant', variant);
      }
      if (action === 'images') {
        const form = await request.formData();
        const id = randomUUID();
        const url = `/media/${id}`;
        const altText = String(form.get('altText'));
        expect((form.get('image') as File).name).toBe('product.webp');
        expect(altText).toMatch(/\p{Script=Arabic}/u);
        expect(product.images).toHaveLength(0);
        const image = { id, url, altText };
        files.set(
          url,
          new Uint8Array(await (form.get('image') as File).arrayBuffer()),
        );
        product.images.push(image);
        return responseAfterWrite('image', image);
      }
      expect(method).toBe('PATCH');
      expect(await request.json()).toEqual({ isActive: true });
      expect(product.images).toHaveLength(1);
      expect(product.variants.length).toBeGreaterThan(0);
      product.isActive = true;
      return responseAfterWrite('publish', product);
    }),
  );
  return { existing, knownCategories, interruption, pages, writes };
}

describe('Catalog Seeder V2', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('validates Arabic data, WebPs and current DTOs without fetching', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const report = vi.fn();
    await run(['--validate'], {}, report);
    expect(fetch).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(
      expect.stringContaining('100 verified WebPs'),
    );
    expect((await catalogAssets.loadAssets(products)).size).toBe(100);
    const checks = [
      ...categories.map((category: Category) =>
        validate(plainToInstance(AdminCreateCategoryDto, category)),
      ),
      ...products.map(({ title, description }: Product) =>
        validate(plainToInstance(CreateProductDto, { title, description })),
      ),
      ...products.flatMap(({ variants }: Product) =>
        variants
          .filter(({ fulfillmentMode }) => fulfillmentMode === 'IN_STOCK')
          .map((variant) =>
            validate(plainToInstance(CreateProductVariantDto, variant)),
          ),
      ),
    ];
    expect((await Promise.all(checks)).flat()).toEqual([]);
  });

  it('resumes each interrupted write and leaves a completed rerun read-only', async () => {
    const manual: Product = {
      id: randomUUID(),
      title: 'منتج يدوي',
      description: 'منتج من خارج كتالوج العرض',
      isActive: true,
      variants: [],
      images: [],
    };
    const originalManual = structuredClone(manual);
    const state = mockCatalog([manual]);
    const report = vi.fn();
    await run([], env, report);
    expect(state.writes).toEqual([]);
    for (const step of ['category', 'draft', 'variant', 'image', 'publish']) {
      state.interruption.add(step);
      await expect(run(['--apply'], env, report)).rejects.toThrow('HTTP 503');
      if (step === 'draft') {
        state.existing[1].title = 'حامل هاتف للمكتب';
        state.existing[1].description =
          'حامل عملي للاستخدام اليومي على المكتب.';
      }
    }
    const firstVariant = state.existing[1].variants[0];
    firstVariant.stockQuantity = 1;
    firstVariant.price = '100.00';
    await run(['--apply'], env, report);
    const writeCount = state.writes.length;
    await run(['--apply'], env, report);
    expect(state.pages).toContain(2);
    expect(state.writes).toHaveLength(writeCount);
    expect(state.knownCategories).toHaveLength(9);
    expect(state.existing.slice(1)).toHaveLength(100);
    expect(
      state.existing
        .slice(1)
        .every(({ isActive, images }) => isActive && images.length === 1),
    ).toBe(true);
    expect(state.existing.flatMap(({ variants }) => variants)).toHaveLength(
      162,
    );
    expect(state.existing[1].variants[0]).toMatchObject({
      stockQuantity: 1,
      price: '100.00',
    });
    expect(state.existing[1].title).toBe('حامل هاتف للمكتب');
    expect(state.existing[1].description).toBe(
      'حامل عملي للاستخدام اليومي على المكتب.',
    );
    expect(state.existing[0]).toEqual(originalManual);
  }, 30_000);

  it('stops before catalog writes on an older backend or an ambiguous title or SKU', async ({
    onTestFinished,
  }) => {
    // All three runs use the same local catalog. Decode and verify its WebPs once.
    const assets = await catalogAssets.loadAssets(products);
    const loadAssetsSpy = vi
      .spyOn(catalogAssets, 'loadAssets')
      .mockResolvedValue(assets);
    onTestFinished(() => {
      loadAssetsSpy.mockRestore();
    });

    const report = vi.fn();
    const old = mockCatalog([], false);
    await expect(run(['--apply'], env, report)).rejects.toThrow(
      'does not advertise',
    );
    expect(old.writes).toEqual([]);

    const collision: Product = {
      ...products[0],
      id: randomUUID(),
      isActive: true,
      variants: [],
      images: [],
    };
    const state = mockCatalog([collision]);
    await expect(run(['--apply'], env, report)).rejects.toThrow(
      'Ambiguous catalog product',
    );
    collision.title = 'منتج يدوي';
    collision.variants.push({ ...products[0].variants[0], isActive: true });
    await expect(run(['--apply'], env, report)).rejects.toThrow(
      'Conflicting SKU',
    );
    expect(state.writes).toEqual([]);
  });

  it('requires apply and exact remote-origin confirmation', () => {
    const origin = 'https://demo.example.test';
    expect(options(['--base-url', origin])).toMatchObject({ apply: false });
    expect(() => options(['--base-url', origin, '--apply'])).toThrow(
      '--confirm-remote',
    );
    expect(() =>
      options([
        '--base-url',
        origin,
        '--apply',
        '--confirm-remote',
        origin + '/',
      ]),
    ).toThrow('--confirm-remote');
    expect(
      options(['--base-url', origin, '--apply', '--confirm-remote', origin])
        .apply,
    ).toBe(true);
  });
});
