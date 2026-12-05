import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Agent, get } from 'node:http';
import { performance } from 'node:perf_hooks';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Category } from '../src/catalog/categories/entities/category.entity.js';
import { ProductImage } from '../src/product-images/product-image.entity.js';
import { ProductVariant } from '../src/product-variants/product-variant.entity.js';
import { Product } from '../src/products/entities/product.entity.js';
import { createPostgresHarness } from './support/postgres-harness.js';

const origin = process.env.PRINT_IT_PERF_ORIGIN;
const pageSize = 20;
const measuredPerListing = 30;
const requestTimeoutMs = 2_000;
const agent = new Agent({ keepAlive: true, maxSockets: 1 });

type Listing = {
  path: string;
  ids: string[];
  pagination?: { page: number; limit: number; total: string };
};

type ListingResponse = {
  data: {
    id: string;
    isActive: boolean;
    variants?: unknown[];
    images?: unknown[];
  }[];
  pagination?: Listing['pagination'];
};

type Samples = { durations: number[]; errors: string[] };

describe.runIf(origin !== undefined)(
  'Local public catalog performance smoke',
  () => {
    const harness = createPostgresHarness();
    let dataSource: DataSource;

    beforeAll(async () => {
      const port = Number(
        origin?.match(/^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})$/)?.[1],
      );
      if (!Number.isInteger(port) || port > 65_535) {
        throw new Error('Set PRINT_IT_PERF_ORIGIN to http://127.0.0.1:<port>');
      }
      const app = await harness.start(port);
      dataSource = app.get(DataSource);
    }, 45_000);

    afterAll(async () => {
      agent.destroy();
      await harness.stop();
    });

    it('measures sequential listing requests and checks the requested pages', async () => {
      const { categoryIds, productIds } = await seedCatalog(dataSource);
      const categories: Listing = {
        path: '/api/v1/categories',
        ids: categoryIds,
      };
      const productPage = (page: number): Listing => ({
        path: `/api/v1/products?page=${page}&limit=${pageSize}`,
        ids: productIds.slice((page - 1) * pageSize, page * pageSize),
        pagination: {
          page,
          limit: pageSize,
          total: productIds.length.toFixed(2),
        },
      });
      const pages = [1, 6, 12].map(productPage);

      const warmup: Samples = { durations: [], errors: [] };
      for (const page of pages) {
        await sample(categories, warmup);
        await sample(page, warmup);
      }
      const emptyPage: Samples = { durations: [], errors: [] };
      await sample(productPage(13), emptyPage);

      const categorySamples: Samples = { durations: [], errors: [] };
      const productSamples: Samples = { durations: [], errors: [] };
      for (let index = 0; index < measuredPerListing; index += 1) {
        await sample(categories, categorySamples);
        await sample(pages[index % pages.length], productSamples);
      }

      console.log(
        JSON.stringify({
          origin,
          concurrency: 1,
          requestTimeoutMs,
          warmup: counts(warmup),
          emptyPage: counts(emptyPage),
          categories: summarize(categorySamples),
          products: summarize(productSamples),
        }),
      );
      expect([
        ...warmup.errors,
        ...emptyPage.errors,
        ...categorySamples.errors,
        ...productSamples.errors,
      ]).toEqual([]);
    }, 150_000);
  },
);

async function seedCatalog(dataSource: DataSource) {
  const categories = Array.from({ length: 14 }, (_, index) => {
    const number = String(index + 1).padStart(2, '0');
    return {
      id: randomUUID(),
      name: `Parts category ${number}`,
      slug: `parts-category-${number}`,
      isActive: index < 12,
    };
  });
  const products = Array.from({ length: 264 }, (_, index) => ({
    id: randomUUID(),
    categoryId: categories[index % 12].id,
    title: `Replacement mounting bracket ${index + 1}`,
    description:
      'Printed replacement bracket for cabinet and shelf assemblies. Check dimensions before fitting.',
    isActive: index % 10 !== 0,
    createdAt: new Date(Date.UTC(2026, 0, 1) - index * 1_000),
  }));

  await dataSource.getRepository(Category).insert(categories);
  await dataSource.getRepository(Product).insert(products);
  await dataSource.getRepository(ProductVariant).insert(
    products.flatMap((product, index) =>
      ['Black', 'White'].map((color, option) => ({
        productId: product.id,
        sku: `smoke-${index + 1}-${option + 1}`,
        material: 'PETG',
        color,
        fulfillmentMode: 'IN_STOCK' as const,
        price: option === 0 ? '18.25' : '23.50',
        stockQuantity: (index + option) % 25,
        isActive: true,
      })),
    ),
  );
  await dataSource.getRepository(ProductImage).insert(
    products.flatMap((product) =>
      [0, 1].map((sortOrder) => ({
        productId: product.id,
        storageKey: `${product.id}-${sortOrder}.webp`,
        sortOrder,
        altText: 'Replacement bracket',
      })),
    ),
  );
  return {
    categoryIds: categories
      .filter((category) => category.isActive)
      .map(({ id }) => id),
    productIds: products
      .filter((product) => product.isActive)
      .map(({ id }) => id),
  };
}

async function sample(listing: Listing, samples: Samples) {
  const start = performance.now();
  try {
    const { status, text } = await readResponse(listing.path);
    const elapsed = performance.now() - start;
    expect(status).toBe(200);
    const { data, pagination } = JSON.parse(text) as ListingResponse;
    expect(pagination).toEqual(listing.pagination);
    expect(data.map(({ id }) => id)).toEqual(listing.ids);
    expect(data.every(({ isActive }) => isActive)).toBe(true);
    if (listing.pagination) {
      expect(
        data.every(
          ({ variants, images }) =>
            variants?.length === 2 && images?.length === 2,
        ),
      ).toBe(true);
    }
    samples.durations.push(elapsed);
  } catch (error) {
    samples.errors.push(`${listing.path}: ${String(error)}`);
  }
}

function readResponse(path: string) {
  return new Promise<{ status: number | undefined; text: string }>(
    (resolve, reject) => {
      const request = get(
        new URL(path, origin),
        { agent, signal: AbortSignal.timeout(requestTimeoutMs) },
        (response) => {
          let text = '';
          response.setEncoding('utf8');
          response.on('data', (chunk: string) => {
            text += chunk;
          });
          response.once('error', reject);
          response.once('end', () =>
            resolve({ status: response.statusCode, text }),
          );
        },
      );
      request.once('error', reject);
    },
  );
}

function counts({ durations, errors }: Samples) {
  return {
    requests: durations.length + errors.length,
    successes: durations.length,
    errors: errors.length,
  };
}

function summarize(samples: Samples) {
  const sorted = samples.durations.toSorted((a, b) => a - b);
  const percentile = (fraction: number) =>
    sorted.length
      ? Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2))
      : null;
  return {
    ...counts(samples),
    p50Ms: percentile(0.5),
    p95Ms: percentile(0.95),
  };
}
