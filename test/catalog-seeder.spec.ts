import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { readFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CreateProductVariantDto } from '../src/product-variants/dto/create-product-variant.dto.js';
import { CreateProductDto } from '../src/products/dto/create-product.dto.js';
// @ts-expect-error The standalone Node CLI uses JavaScript modules.
import { catalog, loadAssets } from '../demo/catalog-data.mjs';
// @ts-expect-error The standalone Node CLI uses JavaScript modules.
import { retryDelay } from '../demo/catalog-http.mjs';
// @ts-expect-error The standalone Node CLI uses JavaScript modules.
import { options, run } from '../demo/seed-catalog.mjs';

type Definition = {
  key: string;
  title: string;
  description: string;
  family: string;
  altText: string;
  variants: Array<{
    sku: string;
    material: string;
    color: string;
    price: string;
    unitCost: string;
  }>;
};

type Image = { id: string; url: string; altText: string; sortOrder: number };

const definitions: Definition[] = catalog(20);
const env = {
  PRINT_IT_ADMIN_EMAIL: 'fixture@example.test',
  PRINT_IT_ADMIN_PASSWORD: 'fixture-password',
};
const origin = 'http://localhost:3002';
const assetFile = new URL(
  '../demo/catalog-assets/phone-stand.webp',
  import.meta.url,
);

function productFixture(definition: Definition, images: Image[] = []) {
  return {
    id: definition.key,
    title: definition.title,
    description: definition.description,
    categoryId: 'category',
    isActive: true,
    images,
    variants: definition.variants.map((variant, index) => ({
      ...variant,
      id: `variant-${index}`,
      isActive: true,
      stockQuantity: 1,
    })),
  };
}

type Product = ReturnType<typeof productFixture>;
type Handler = (
  request: Request,
  path: string,
) => Promise<Response | undefined>;

function mockApi(products: Product[], handle: Handler = async () => undefined) {
  const calls: string[] = [];
  let auth: 'anonymous' | 'admin' = 'anonymous';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: URL, init: RequestInit) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const path = url.pathname.replace(/^\/api\/v1/, '');
      const cookie = request.headers.get('cookie');
      const csrf = request.headers.get('x-csrf-token');
      calls.push(`${request.method} ${path}${url.search}`);
      expect(url.origin).toBe(origin);

      if (path === '/auth/csrf-token') {
        if (cookie === null) auth = 'anonymous';
        if (auth === 'admin') expect(cookie).toBe('custom-sid=rotated');
        return Response.json(
          { csrfToken: auth },
          {
            headers: {
              'Set-Cookie': `custom-sid=${auth === 'admin' ? 'rotated' : 'initial'}; Path=/; HttpOnly`,
            },
          },
        );
      }
      if (path === '/auth/login') {
        expect(cookie).toBe('custom-sid=initial');
        expect(csrf).toBe('anonymous');
        auth = 'admin';
        return Response.json(
          { user: { role: 'ADMIN', isVerified: true } },
          {
            headers: { 'Set-Cookie': 'custom-sid=rotated; Path=/; HttpOnly' },
          },
        );
      }
      if (!path.startsWith('/media/')) {
        expect(cookie).toBe('custom-sid=rotated');
        if (request.method !== 'GET') expect(csrf).toBe('admin');
      }

      const response = await handle(request, path);
      if (response) return response;
      if (path === '/admin/products') {
        const page = Number(url.searchParams.get('page'));
        const limit = Number(url.searchParams.get('limit'));
        return Response.json({
          data: products.slice((page - 1) * limit, page * limit),
          pagination: { page, limit, total: products.length.toFixed(2) },
        });
      }
      if (path === '/admin/categories') return Response.json({ data: [] });
      const product = products.find(
        (entry) => path === `/admin/products/${entry.id}`,
      );
      if (product) return Response.json(product);
      throw new Error(`Unexpected request ${request.method} ${path}`);
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('catalog demo seeder', () => {
  it('generates stable products and valid variant payloads across all four sizes', async () => {
    const all: Definition[] = catalog(200);
    expect(new Set(all.map((product) => product.key)).size).toBe(200);
    expect(new Set(all.map((product) => product.description)).size).toBe(200);
    expect(new Set(all.map((product) => product.family)).size).toBe(10);
    for (const count of [20, 50, 100])
      expect(catalog(count)).toEqual(all.slice(0, count));
    const skus = all.flatMap((product) =>
      product.variants.map((variant) => variant.sku),
    );
    expect(new Set(skus).size).toBe(skus.length);
    for (const product of all) {
      const { title, description, variants } = product;
      expect(
        await validate(
          plainToInstance(CreateProductDto, { title, description }),
        ),
      ).toEqual([]);
      expect(variants.length).toBeGreaterThanOrEqual(2);
      expect(variants.length).toBeLessThanOrEqual(3);
      expect(
        new Set(
          variants.map((variant) => `${variant.material}/${variant.color}`),
        ).size,
      ).toBe(variants.length);
      for (const variant of variants) {
        expect(
          await validate(plainToInstance(CreateProductVariantDto, variant)),
        ).toEqual([]);
        expect(Number(variant.price)).toBeGreaterThan(Number(variant.unitCost));
      }
    }
    expect((await loadAssets(all)).size).toBe(10);
  });

  it('validates counts, confirms the exact remote origin and parses Retry-After', () => {
    expect(options([])).toMatchObject({ count: 100, apply: false });
    expect(options(['--repair-media'])).toMatchObject({
      count: 200,
      apply: false,
    });
    expect(() => options(['--count', '21'])).toThrow('--count');
    const remote = ['--base-url', 'https://demo.example.test', '--apply'];
    expect(() => options(remote)).toThrow('--confirm-remote');
    expect(
      options([...remote, '--confirm-remote', 'https://demo.example.test'])
        .apply,
    ).toBe(true);
    expect(retryDelay('2', 0)).toBe(2000);
    expect(retryDelay('Thu, 01 Jan 1970 00:00:03 GMT', 0, 1000)).toBe(2000);
    expect(retryDelay(null, 1)).toBe(4000);
  });

  it('authenticates a dry-run, retries a 429 and inspects all pages without Catalog writes', async () => {
    const products = Array.from({ length: 101 }, (_, index) => ({
      ...productFixture(definitions[0]),
      id: String(index),
      title: 'Manual product',
      description: 'Manually added',
      variants: [],
    }));
    let retry = true;
    const calls = mockApi(products, async (_request, path) => {
      if (path === '/admin/products' && retry) {
        retry = false;
        return new Response(null, {
          status: 429,
          headers: { 'Retry-After': '0' },
        });
      }
    });
    const report = vi.fn();
    await run(['--count', '20'], env, report);
    expect(calls.filter((call) => !call.startsWith('GET'))).toEqual([
      'POST /auth/login',
    ]);
    expect(calls.filter((call) => call.includes('page=1'))).toHaveLength(2);
    expect(calls).toContain('GET /admin/products?page=2&limit=100');
    expect(report).toHaveBeenCalledWith(
      expect.stringContaining('Inspected 101'),
    );
  });

  it('creates a missing draft with an existing active category and refuses a manual title collision', async () => {
    const [definition] = definitions;
    const workingImages = definitions.slice(1).map((entry) =>
      productFixture(entry, [
        {
          id: entry.key,
          url: `/media/${entry.family}`,
          altText: entry.altText,
          sortOrder: 0,
        },
      ]),
    );
    const product = productFixture(definition);
    product.isActive = false;
    product.variants = [];
    const assets: Map<string, { bytes: Buffer }> =
      await loadAssets(definitions);
    let collision = true;
    const calls = mockApi(workingImages, async (request, path) => {
      if (path === '/admin/categories') {
        expect(request.method).toBe('GET');
        return Response.json({
          data: [
            {
              id: 'existing-office',
              name: 'Office',
              slug: 'office',
              isActive: true,
            },
          ],
        });
      }
      if (path === '/admin/products' && request.method === 'GET' && collision) {
        return Response.json({
          data: [
            {
              ...product,
              description: 'A description from a manually created product',
            },
          ],
          pagination: { page: 1, limit: 100, total: '1.00' },
        });
      }
      if (path === '/admin/products' && request.method === 'POST') {
        expect(await request.json()).toEqual({
          title: definition.title,
          description: definition.description,
          categoryId: 'existing-office',
        });
        workingImages.push(product);
        return Response.json(product, { status: 201 });
      }
      if (path.endsWith('/variants')) {
        const variant = await request.json();
        product.variants.push({ ...variant, id: variant.sku });
        return Response.json(variant, { status: 201 });
      }
      if (path.endsWith('/images')) {
        const form = await request.formData();
        expect((form.get('image') as File).name).toBe('phone-stand.webp');
        const image = {
          id: 'new',
          url: '/media/phone-stand',
          altText: definition.altText,
          sortOrder: 0,
        };
        product.images.push(image);
        return Response.json(image, { status: 201 });
      }
      if (path.startsWith('/media/')) {
        return new Response(new Uint8Array(assets.get(path.slice(7))!.bytes), {
          headers: { 'Content-Type': 'image/webp' },
        });
      }
      if (
        path === `/admin/products/${product.id}` &&
        request.method === 'PATCH'
      ) {
        product.isActive = true;
        return Response.json(product);
      }
    });

    await expect(
      run(['--count', '20', '--apply'], env, vi.fn()),
    ).rejects.toThrow('Ambiguous or unowned');
    expect(calls.some((call) => call.startsWith('POST /admin'))).toBe(false);
    collision = false;
    await run(['--count', '20', '--apply'], env, vi.fn());
    expect(product.variants).toHaveLength(definition.variants.length);
    expect(product.images).toHaveLength(1);
    expect(product.isActive).toBe(true);
    expect(
      calls.filter((call) => call === 'POST /admin/products'),
    ).toHaveLength(1);
  });

  it('resumes a partially written draft without replacing existing variants or stock', async () => {
    const [definition] = definitions;
    const product = productFixture(definition);
    product.isActive = false;
    product.variants.splice(1);
    const preserved = { ...product.variants[0] };
    const products = [
      product,
      ...definitions.slice(1).map((entry) =>
        productFixture(entry, [
          {
            id: entry.key,
            url: `/media/${entry.family}`,
            altText: entry.altText,
            sortOrder: 0,
          },
        ]),
      ),
    ];
    const asset = await readFile(assetFile);
    const assets: Map<string, { bytes: Buffer }> =
      await loadAssets(definitions);
    let failAfterSaving = true;
    const calls = mockApi(products, async (request, path) => {
      if (path === `/admin/products/${product.id}/variants`) {
        const variant = await request.json();
        product.variants.push({ ...variant, id: variant.sku });
        if (failAfterSaving) {
          failAfterSaving = false;
          return new Response(null, { status: 503 });
        }
        return Response.json(variant, { status: 201 });
      }
      if (path === `/admin/products/${product.id}/images`) {
        const form = await request.formData();
        expect(form.get('altText')).toBe(definition.altText);
        const image = {
          id: 'seed-image',
          altText: definition.altText,
          url: '/media/new',
          sortOrder: 0,
        };
        product.images.push(image);
        return Response.json(image, { status: 201 });
      }
      if (
        path === `/admin/products/${product.id}` &&
        request.method === 'PATCH'
      ) {
        expect(await request.json()).toEqual({ isActive: true });
        product.isActive = true;
        return Response.json(product);
      }
      if (path === '/media/new') {
        expect(request.headers.get('cookie')).toBe(
          product.isActive ? null : 'custom-sid=rotated',
        );
        return new Response(new Uint8Array(asset), {
          headers: { 'Content-Type': 'image/webp' },
        });
      }
      if (path.startsWith('/media/')) {
        return new Response(new Uint8Array(assets.get(path.slice(7))!.bytes), {
          headers: { 'Content-Type': 'image/webp' },
        });
      }
    });
    await expect(
      run(['--count', '20', '--apply'], env, vi.fn()),
    ).rejects.toThrow('HTTP 503');
    await run(['--count', '20', '--apply'], env, vi.fn());
    await run(['--count', '20', '--apply'], env, vi.fn());
    expect(product.variants[0]).toEqual(preserved);
    expect(product.variants.map((variant) => variant.sku)).toEqual(
      definition.variants.map((variant) => variant.sku),
    );
    expect(product.isActive).toBe(true);
    expect(calls.filter((call) => call.endsWith('/variants'))).toHaveLength(
      definition.variants.length - 1,
    );
    expect(
      calls.filter(
        (call) => call === `POST /admin/products/${product.id}/images`,
      ),
    ).toHaveLength(1);
  });

  it('repairs a missing seed image only after verifying bytes and preserves manual images', async () => {
    const [definition] = definitions;
    const stale = {
      id: 'old',
      url: '/media/old',
      altText: definition.altText,
      sortOrder: 3,
    };
    const manual = {
      id: 'manual',
      url: '/media/manual',
      altText: 'Owner photo',
      sortOrder: 2,
    };
    const replacement = { ...stale, id: 'new', url: '/media/new' };
    const product = productFixture(definition, [stale, manual]);
    const originalVariants = structuredClone(product.variants);
    const asset = await readFile(assetFile);
    let valid = false;
    const calls = mockApi([product], async (request, path) => {
      const prefix = `/admin/products/${product.id}/images`;
      if (path === '/media/old') return new Response(null, { status: 404 });
      if (path === '/media/new') {
        expect(request.headers.get('cookie')).toBeNull();
        return new Response(valid ? new Uint8Array(asset) : 'broken', {
          headers: { 'Content-Type': 'image/webp' },
        });
      }
      if (path === prefix) {
        const form = await request.formData();
        expect(form.get('sortOrder')).toBe('3');
        expect(await (form.get('image') as File).arrayBuffer()).toEqual(
          new Uint8Array(asset).buffer,
        );
        product.images.push(replacement);
        return Response.json(replacement, { status: 201 });
      }
      if (path === `${prefix}/old`) {
        product.images = product.images.filter((image) => image.id !== 'old');
        return new Response(null, { status: 204 });
      }
    });
    await run(['--repair-media'], env, vi.fn());
    expect(product.images).toEqual([stale, manual]);
    await expect(
      run(['--repair-media', '--apply'], env, vi.fn()),
    ).rejects.toThrow('Unexpected image bytes');
    expect(product.images).toEqual([stale, manual, replacement]);
    expect(calls.some((call) => call.startsWith('DELETE'))).toBe(false);

    valid = true;
    await run(['--repair-media', '--apply'], env, vi.fn());
    expect(product.images).toEqual([manual, replacement]);
    expect(product.variants).toEqual(originalVariants);
    expect(product.isActive).toBe(true);
    expect(calls.at(-2)).toBe('GET /media/new');
    expect(calls.at(-1)).toBe(
      `DELETE /admin/products/${product.id}/images/old`,
    );
    expect(
      calls.filter(
        (call) => call === `POST /admin/products/${product.id}/images`,
      ),
    ).toHaveLength(1);
  });
});
