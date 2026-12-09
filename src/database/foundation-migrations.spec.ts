import { readdirSync } from 'node:fs';
import type { QueryRunner } from 'typeorm';
import { expect, it, vi } from 'vitest';
import { CreateCatalogSchema1795824001000 } from './migrations/1795824001000-CreateCatalogSchema.js';
import { CreateCustomManufacturingSchema1795824002000 } from './migrations/1795824002000-CreateCustomManufacturingSchema.js';
import { CreateCommerceSchema1795824003000 } from './migrations/1795824003000-CreateCommerceSchema.js';
import { CreateUserFavoriteProducts1795824004000 } from './migrations/1795824004000-CreateUserFavoriteProducts.js';
import { AddCustomRequestPreferences1795824005000 } from './migrations/1795824005000-AddCustomRequestPreferences.js';
import { CreateNotifications1795824006000 } from './migrations/1795824006000-CreateNotifications.js';

const groups = [
  {
    migration: new CreateCatalogSchema1795824001000(),
    tables: ['categories', 'products', 'product_variants', 'product_images'],
  },
  {
    migration: new CreateCustomManufacturingSchema1795824002000(),
    tables: ['custom_requests', 'request_attachments', 'quotes'],
  },
  {
    migration: new CreateCommerceSchema1795824003000(),
    tables: ['orders', 'order_items', 'payment_attempts', 'order_item_reviews'],
  },
  {
    migration: new CreateUserFavoriteProducts1795824004000(),
    tables: ['user_favorite_products'],
  },
  {
    migration: new CreateNotifications1795824006000(),
    tables: ['notifications'],
  },
];

async function recordDdl() {
  const query = vi
    .fn<(sql: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const runner = { query } as unknown as QueryRunner;

  const statements = [];
  for (const { migration, tables } of groups) {
    await migration.up(runner);
    await migration.down(runner);
    const [[up], [down]] = query.mock.calls;
    statements.push({ tables, up, down });
    query.mockClear();
  }
  return statements;
}

it('discovers the ordered migrations including extended notifications, their outbox, and chat', () => {
  const filenames = readdirSync(new URL('./migrations/', import.meta.url))
    .filter((file) => file.endsWith('.ts'))
    .sort();
  expect(filenames.slice(0, 4)).toEqual([
    '1732700000000-CreateUsersTable.ts',
    '1732701000000-AddUserFullName.ts',
    '1732702000000-AddUserOtpFields.ts',
    '1795824000000-AlignUserSchema.ts',
  ]);
  expect(filenames.slice(4)).toEqual([
    '1795824001000-CreateCatalogSchema.ts',
    '1795824002000-CreateCustomManufacturingSchema.ts',
    '1795824003000-CreateCommerceSchema.ts',
    '1795824004000-CreateUserFavoriteProducts.ts',
    '1795824005000-AddCustomRequestPreferences.ts',
    '1795824006000-CreateNotifications.ts',
    '1795824007000-AddAccountRecovery.ts',
    '1795824008000-ExtendNotifications.ts',
    '1795824009000-CreateNotificationEmailOutbox.ts',
    '1795824010000-CreateCustomRequestMessages.ts',
  ]);
});

it('adds nullable preferences and reverses only those column additions', async () => {
  const query = vi
    .fn<(sql: string) => Promise<void>>()
    .mockResolvedValue(undefined);
  const runner = { query } as unknown as QueryRunner;
  const migration = new AddCustomRequestPreferences1795824005000();
  await migration.up(runner);
  await migration.down(runner);
  expect(
    query.mock.calls.map(([sql]) => sql.trim().replace(/\s+/g, ' ')),
  ).toEqual([
    'ALTER TABLE custom_requests ADD COLUMN preferred_material VARCHAR(120), ADD COLUMN preferred_color VARCHAR(120);',
    'ALTER TABLE custom_requests DROP COLUMN preferred_color, DROP COLUMN preferred_material;',
  ]);
});

it('creates referenced tables before dependants and rolls each group back in reverse', async () => {
  const available = new Set(['users']);
  for (const { tables, up, down } of await recordDdl()) {
    const definitions = [
      ...up.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\s*\);/g),
    ];
    expect(definitions.map(([, table]) => table)).toEqual(tables);
    for (const [, table, definition] of definitions) {
      available.add(table);
      for (const [, target] of definition.matchAll(/REFERENCES (\w+)\(id\)/g)) {
        expect(available.has(target), `${table} references ${target}`).toBe(
          true,
        );
      }
    }
    expect(
      [...down.matchAll(/DROP TABLE (\w+);/g)].map(([, table]) => table),
    ).toEqual([...tables].reverse());
    expect(down).not.toMatch(/CASCADE|\busers\b/i);
  }
  expect(available.size).toBe(14);
});

it('creates the Favorites junction with cascading foreign keys and rolls back only that table', async () => {
  const [, , , favorites] = await recordDdl();
  expect(
    favorites.up
      .trim()
      .split('\n')
      .map((line) => line.trim()),
  ).toEqual([
    'CREATE TABLE user_favorite_products (',
    'user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,',
    'product_id UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,',
    'created_at TIMESTAMPTZ NOT NULL DEFAULT now(),',
    'PRIMARY KEY (user_id, product_id)',
    ');',
    'CREATE INDEX user_favorite_products_product_idx ON user_favorite_products (product_id);',
  ]);
  expect(favorites.down.trim()).toBe('DROP TABLE user_favorite_products;');
});

it('installs the conditional constraints and indexes in SQL', async () => {
  const [catalog, custom, commerce] = await recordDdl();
  expect(catalog.up).toContain(
    'CREATE UNIQUE INDEX product_variant_specs_uq ON product_variants',
  );
  expect(catalog.up).toContain(
    '(product_id, lower(btrim(material)), lower(btrim(color)))',
  );
  expect(catalog.up).toContain(
    "fulfillment_mode = 'IN_STOCK' AND estimated_production_days IS NULL",
  );
  expect(custom.up).toContain('CHECK (source_request_id IS DISTINCT FROM id)');
  expect(custom.up).toContain(
    'size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760)',
  );
  expect(custom.up).toMatch(
    /request_id UUID NOT NULL CONSTRAINT "REL_\w+" UNIQUE REFERENCES custom_requests\(id\)/,
  );
  expect(custom.up).toContain('CHECK (total = unit_price * quantity)');
  expect(commerce.up).toContain(
    'CHECK (num_nonnulls(product_variant_id, quote_id) = 1)',
  );
  expect(commerce.up).toContain('UNIQUE (order_id, product_variant_id)');
  expect(commerce.up).toMatch(
    /quote_id UUID CONSTRAINT "REL_\w+" UNIQUE REFERENCES quotes\(id\)/,
  );
  expect(commerce.up).toMatch(
    /order_item_id UUID NOT NULL CONSTRAINT "REL_\w+" UNIQUE REFERENCES order_items\(id\)/,
  );
  expect(commerce.up).toMatch(
    /CREATE UNIQUE INDEX one_successful_payment_per_order ON payment_attempts \(order_id\)\s+WHERE status = 'SUCCEEDED'/,
  );
  const moneyDefinitions = [catalog.up, custom.up, commerce.up]
    .join('\n')
    .match(/NUMERIC\(12,2\)/g);
  expect(moneyDefinitions).toHaveLength(12);
});
