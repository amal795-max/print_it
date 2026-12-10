import { createHash } from 'node:crypto';
import type { FulfillmentMode } from '../../product-variants/product-variant.entity.js';
import type { SeedConfig } from './config.js';
import type { Artwork, MediaFile } from './local-media.js';

interface VariantDefinition {
  sku: string;
  material: string;
  color: string;
  price: string;
  unitCost: string;
  fulfillmentMode: FulfillmentMode;
  stockQuantity: number;
  estimatedProductionDays?: number;
}

interface ProductDefinition {
  key: string;
  title: string;
  description: string;
  categorySlug: string;
  variants: VariantDefinition[];
}

interface Definitions {
  categories: { slug: string; name: string }[];
  products: ProductDefinition[];
}

export async function loadCatalog() {
  // Source and compiled entry points are both three levels below the package root.
  const base = new URL('../../../demo/catalog-v2/', import.meta.url);
  const definitions = (await import(
    new URL('data.mjs', base).href
  )) as Definitions;
  const assetsModule = (await import(new URL('assets.mjs', base).href)) as {
    loadAssets(products: ProductDefinition[]): Promise<Map<string, Artwork>>;
  };
  const assets = await assetsModule.loadAssets(definitions.products);
  return { ...definitions, assets };
}

export const day = 86_400_000;
export const hour = 3_600_000;
export const historyDays = 365;
export type Account = { id: string; full_name: string; phone: string };

export function cents(amount: string): bigint {
  return BigInt(amount.replace('.', ''));
}

export function money(value: bigint): string {
  const digits = value.toString().padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function hash(value: string) {
  return createHash('sha256').update(value).digest();
}

export function seedId(
  database: string,
  kind: string,
  key: number | string,
  version = 8,
): string {
  const bytes = hash(`print-it/database-seed/v1/${database}/${kind}/${key}`);
  bytes[6] = (bytes[6] & 15) | (version << 4);
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function recipeKey(config: SeedConfig, demo: Account, admin: Account) {
  return hash(
    JSON.stringify([
      'in-stock-catalog-v1',
      config.seed,
      config.counts,
      config.emails,
      config.shippingFee,
      demo.id,
      demo.full_name,
      demo.phone,
      admin.id,
    ]),
  )
    .toString('hex')
    .slice(0, 24);
}

const givenNames = [
  'نور',
  'ليان',
  'ريم',
  'سامر',
  'كريم',
  'مروان',
  'ميس',
  'هبة',
  'لينا',
  'يزن',
];
const familyNames = [
  'اليوسف',
  'النجار',
  'الحسن',
  'عبد الله',
  'الخطيب',
  'الرفاعي',
  'الدرويش',
];

export class SeedRecords {
  constructor(
    readonly config: SeedConfig,
    readonly catalog: Awaited<ReturnType<typeof loadCatalog>>,
    readonly asOf: number,
    readonly demo: Account,
    readonly admin: Account,
  ) {}

  id(kind: string, key: number | string, version?: number) {
    return seedId(this.config.database, kind, key, version);
  }

  random(kind: string, key: number, ceiling: number): number {
    return hash(`${this.config.seed}/${kind}/${key}`).readUInt32BE(0) % ceiling;
  }

  /** Spread consecutive records across all months, keeping the latest day for active quotes. */
  historical(kind: string, index: number, latestDays = 12): number {
    const month = (index * 7) % 12;
    const age = latestDays + month * 29 + this.random(kind, index, 29);
    return (
      this.asOf - age * day - this.random(`${kind}-hour`, index, 24) * hour
    );
  }

  synthetic(index: number) {
    const first =
      givenNames[this.random('first-name', index, givenNames.length)];
    const last =
      familyNames[this.random('last-name', index, familyNames.length)];
    return {
      id: this.id('customer', index),
      full_name: `${first} ${last}`,
      // Non-dialable local placeholders with the same shape as the auth DTO.
      phone: `000000${String(index + 1).padStart(8, '0')}`,
    };
  }

  customer(index: number, demoWindow: number): Account {
    if (index < demoWindow || index % 17 === 0) return this.demo;
    return this.synthetic(
      this.random('customer', index, this.config.counts.customers),
    );
  }

  user(index: number, passwordHash: string) {
    const created = new Date(
      index === 0
        ? this.asOf - historyDays * day
        : this.asOf - (360 + (index % 6)) * day,
    );
    const email =
      index === 0
        ? anchorEmail(recipeKey(this.config, this.demo, this.admin))
        : `fixture-${index + 1}@print-it.invalid`;
    return {
      ...this.synthetic(index),
      email,
      password_hash: passwordHash,
      role: 'CUSTOMER',
      is_verified: true,
      created_at: created,
      updated_at: created,
    };
  }

  category(category: Definitions['categories'][number]) {
    const created = new Date(this.asOf - historyDays * day);
    return {
      id: this.id('category', category.slug),
      name: category.name,
      slug: `db-v2-${category.slug}`,
      is_active: true,
      created_at: created,
      updated_at: created,
    };
  }

  product(index: number) {
    const definition =
      this.catalog.products[index % this.catalog.products.length];
    const edition = Math.floor(index / this.catalog.products.length);
    const title =
      edition === 0
        ? definition.title
        : `${definition.title} — إصدار ${edition + 1}`;
    const created = new Date(this.asOf - 360 * day);
    return {
      definition,
      row: {
        id: this.id('product', index),
        category_id: this.id('category', definition.categorySlug),
        title,
        description: definition.description,
        is_active: index % 29 !== 28,
        created_at: created,
        updated_at: created,
      },
    };
  }

  variant(index: number, option: number, product = this.product(index)) {
    const definition = product.definition.variants[option];
    const available =
      index % 13 === 12 ? 0 : index % 5 === 4 ? 1 : definition.stockQuantity;
    return {
      id: this.id('variant', `${index}/${option}`),
      product_id: product.row.id,
      sku: `DBV2-${definition.sku}-${index + 1}`,
      material: definition.material,
      color: definition.color,
      price: definition.price,
      unit_cost: (index + option) % 7 === 0 ? null : definition.unitCost,
      currency: 'SYP',
      fulfillment_mode: definition.fulfillmentMode,
      stock_quantity: definition.fulfillmentMode === 'IN_STOCK' ? available : 0,
      estimated_production_days: definition.estimatedProductionDays ?? null,
      is_active: option === 0 || index % 19 !== 18,
      created_at: product.row.created_at,
      updated_at: product.row.created_at,
    };
  }

  productImage(index: number, product = this.product(index)) {
    return {
      id: this.id('image', index),
      product_id: product.row.id,
      storage_key: `${this.id('product-media', index, 4)}.webp`,
      alt_text: product.row.title,
      sort_order: 0,
      created_at: product.row.created_at,
    };
  }

  requestArtwork(index: number): Artwork {
    const key =
      this.catalog.products[
        this.random('attachment', index, this.catalog.products.length)
      ].key;
    return this.catalog.assets.get(key)!;
  }

  *productMedia(): Iterable<MediaFile> {
    for (let index = 0; index < this.config.counts.products; index++) {
      const product = this.product(index);
      yield {
        key: this.productImage(index, product).storage_key,
        artwork: this.catalog.assets.get(product.definition.key)!,
      };
    }
  }

  *requestMedia(): Iterable<MediaFile> {
    for (let index = 0; index < this.config.counts.requests; index++) {
      yield {
        key: this.id('request-media', index, 4),
        artwork: this.requestArtwork(index),
      };
    }
  }
}

export function anchorEmail(recipe: string): string {
  return `fixture-${recipe}@print-it.invalid`;
}
