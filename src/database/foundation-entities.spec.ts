import { DataSource } from 'typeorm';
import { beforeAll, describe, expect, it } from 'vitest';
import { UserFavoriteProduct } from '../catalog/user-favorite-product.entity.js';
import { User } from '../users/user.entity.js';
import { foundationEntities } from './foundation-entities.js';

class OfflineDataSource extends DataSource {
  loadMetadata() {
    return this.buildMetadatas();
  }
}

const dataSource = new OfflineDataSource({
  type: 'postgres',
  entities: [User, ...foundationEntities],
});

const expectedColumns = {
  categories: 'id name slug is_active created_at updated_at',
  products: 'id category_id title description is_active created_at updated_at',
  product_variants:
    'id product_id sku material color price unit_cost currency fulfillment_mode stock_quantity estimated_production_days is_active created_at updated_at',
  product_images: 'id product_id storage_key alt_text sort_order created_at',
  custom_requests:
    'id customer_id source_request_id type title description quantity preferred_material preferred_color measurements_mm status review_cycle review_note rejection_reason created_at updated_at',
  request_attachments:
    'id request_id storage_key original_filename mime_type size_bytes created_at',
  custom_request_messages:
    'id custom_request_id sender_id sender_role client_message_id text created_at',
  quotes:
    'id request_id admin_id quantity material unit_price total estimated_cost currency estimated_days notes status expires_at created_at',
  orders:
    'id customer_id source status shipping_address subtotal shipping_fee total currency idempotency_key created_at updated_at',
  order_items:
    'id order_id product_variant_id quote_id title_snapshot material_snapshot color_snapshot quantity unit_price line_total estimated_cost fulfillment_mode estimated_production_days',
  payment_attempts:
    'id order_id status amount currency idempotency_key failure_reason created_at',
  order_item_reviews: 'id order_item_id customer_id rating comment created_at',
  notifications:
    'id recipient_id order_id custom_request_id quote_id payment_attempt_id event_key type order_status title message read_at created_at',
};

describe('database foundation metadata', () => {
  beforeAll(async () => {
    await dataSource.loadMetadata();
  });

  it('registers eighteen tables and preserves the existing column mappings', () => {
    expect(
      dataSource.entityMetadatas.map((metadata) => metadata.tableName).sort(),
    ).toEqual(
      [
        'users',
        'notification_email_outbox',
        'account_rate_limits',
        'password_reset_challenges',
        'user_favorite_products',
        ...Object.keys(expectedColumns),
      ].sort(),
    );

    for (const [table, columns] of Object.entries(expectedColumns)) {
      const metadata = dataSource.getMetadata(table);
      expect(
        metadata.columns.map(({ databaseName }) => databaseName),
        table,
      ).toEqual(columns.split(' '));
      expect(metadata.primaryColumns, table).toEqual([
        expect.objectContaining({
          databaseName: 'id',
          type: 'uuid',
          generationStrategy: 'uuid',
        }),
      ]);
    }
  });

  it('maps Favorites to a composite UUID key with a creation timestamp and product index', () => {
    const favorites = dataSource.getMetadata(UserFavoriteProduct);
    expect(favorites.tableName).toBe('user_favorite_products');
    expect(favorites.columns.map(({ databaseName }) => databaseName)).toEqual([
      'user_id',
      'product_id',
      'created_at',
    ]);
    expect(favorites.primaryColumns).toEqual(
      ['user_id', 'product_id'].map((databaseName) =>
        expect.objectContaining({
          databaseName,
          type: 'uuid',
          isNullable: false,
          isGenerated: false,
          primaryKeyConstraintName: 'user_favorite_products_pkey',
        }),
      ),
    );
    const createdAt = favorites.findColumnWithPropertyName('createdAt');
    expect(createdAt).toMatchObject({
      type: 'timestamptz',
      isNullable: false,
      isCreateDate: true,
    });
    expect(dataSource.driver.normalizeDefault(createdAt!)).toBe('now()');
    expect(favorites.indices).toEqual([
      expect.objectContaining({
        name: 'user_favorite_products_product_idx',
        columns: [expect.objectContaining({ databaseName: 'product_id' })],
        isUnique: false,
      }),
    ]);
    expect(favorites.foreignKeys.map(({ name }) => name).sort()).toEqual([
      'user_favorite_products_product_id_fkey',
      'user_favorite_products_user_id_fkey',
    ]);
  });

  it('resolves all foreign keys and their delete actions', () => {
    const keys = dataSource.entityMetadatas.flatMap(
      ({ tableName, foreignKeys }) =>
        foreignKeys.map((key) => [
          tableName,
          key.columnNames.join(','),
          key.referencedEntityMetadata.tableName,
          key.referencedColumnNames.join(','),
          key.onDelete,
        ]),
    );

    expect(keys.sort()).toEqual(
      [
        ['products', 'category_id', 'categories', 'id', 'SET NULL'],
        ['product_variants', 'product_id', 'products', 'id', 'RESTRICT'],
        ['product_images', 'product_id', 'products', 'id', 'RESTRICT'],
        ['user_favorite_products', 'user_id', 'users', 'id', 'CASCADE'],
        ['user_favorite_products', 'product_id', 'products', 'id', 'CASCADE'],
        ['custom_requests', 'customer_id', 'users', 'id', 'RESTRICT'],
        [
          'custom_requests',
          'source_request_id',
          'custom_requests',
          'id',
          'RESTRICT',
        ],
        [
          'request_attachments',
          'request_id',
          'custom_requests',
          'id',
          'RESTRICT',
        ],
        [
          'custom_request_messages',
          'custom_request_id',
          'custom_requests',
          'id',
          'CASCADE',
        ],
        ['custom_request_messages', 'sender_id', 'users', 'id', 'RESTRICT'],
        ['quotes', 'request_id', 'custom_requests', 'id', 'RESTRICT'],
        ['quotes', 'admin_id', 'users', 'id', 'RESTRICT'],
        ['orders', 'customer_id', 'users', 'id', 'RESTRICT'],
        ['order_items', 'order_id', 'orders', 'id', 'RESTRICT'],
        [
          'order_items',
          'product_variant_id',
          'product_variants',
          'id',
          'RESTRICT',
        ],
        ['order_items', 'quote_id', 'quotes', 'id', 'RESTRICT'],
        ['payment_attempts', 'order_id', 'orders', 'id', 'RESTRICT'],
        [
          'order_item_reviews',
          'order_item_id',
          'order_items',
          'id',
          'RESTRICT',
        ],
        ['order_item_reviews', 'customer_id', 'users', 'id', 'RESTRICT'],
        ['notifications', 'recipient_id', 'users', 'id', 'CASCADE'],
        ['notifications', 'order_id', 'orders', 'id', 'CASCADE'],
        [
          'notifications',
          'custom_request_id',
          'custom_requests',
          'id',
          'CASCADE',
        ],
        ['notifications', 'quote_id', 'quotes', 'id', 'CASCADE'],
        [
          'notifications',
          'payment_attempt_id',
          'payment_attempts',
          'id',
          'CASCADE',
        ],
        [
          'notification_email_outbox',
          'notification_id',
          'notifications',
          'id',
          'CASCADE',
        ],
        ['password_reset_challenges', 'user_id', 'users', 'id', 'CASCADE'],
      ].sort(),
    );
    expect(
      dataSource
        .getMetadata('products')
        .findColumnWithPropertyName('categoryId')?.isNullable,
    ).toBe(true);
    expect(
      dataSource
        .getMetadata('custom_requests')
        .findRelationWithPropertyPath('sourceRequest')?.inverseRelation
        ?.propertyName,
    ).toBe('reorders');
  });

  it('maps custom request preferences to nullable bounded text columns', () => {
    const metadata = dataSource.getMetadata('custom_requests');
    for (const field of ['preferredMaterial', 'preferredColor']) {
      expect(metadata.findColumnWithPropertyName(field)).toMatchObject({
        type: 'varchar',
        isNullable: true,
        length: '120',
      });
    }
  });

  it('preserves decimal money as strings and uses the documented storage types', () => {
    const moneyColumns = dataSource.entityMetadatas.flatMap(({ columns }) =>
      columns.filter(({ type }) => type === 'numeric'),
    );
    expect(moneyColumns).toHaveLength(12);
    for (const column of moneyColumns) {
      expect(column).toMatchObject({ precision: 12, scale: 2 });
      expect(dataSource.driver.prepareHydratedValue('123.40', column)).toBe(
        '123.40',
      );
    }
    expect(
      dataSource
        .getMetadata('orders')
        .findColumnWithPropertyName('shippingAddress'),
    ).toMatchObject({ type: 'jsonb', isNullable: false });
    expect(
      dataSource
        .getMetadata('request_attachments')
        .findColumnWithPropertyName('sizeBytes'),
    ).toMatchObject({ type: 'bigint' });
    expect(
      dataSource
        .getMetadata('product_variants')
        .findColumnWithPropertyName('color'),
    ).toMatchObject({ length: '80' });
  });

  it('maps one-to-one uniqueness, checks, and the partial successful-payment index', () => {
    for (const [table, property, column] of [
      ['quotes', 'request', 'request_id'],
      ['order_items', 'quote', 'quote_id'],
      ['order_item_reviews', 'orderItem', 'order_item_id'],
    ]) {
      const metadata = dataSource.getMetadata(table);
      expect(
        metadata.findRelationWithPropertyPath(property)?.isOneToOneOwner,
      ).toBe(true);
      expect(
        metadata.uniques.map(({ columns }) =>
          columns.map(({ databaseName }) => databaseName),
        ),
      ).toContainEqual([column]);
    }

    const variants = dataSource.getMetadata('product_variants');
    expect(variants.checks).toContainEqual(
      expect.objectContaining({
        name: 'variant_mode_stock_ck',
        expression: expect.stringContaining(
          "fulfillment_mode = 'MADE_TO_ORDER' AND stock_quantity = 0",
        ),
      }),
    );
    expect(variants.indices).toContainEqual(
      expect.objectContaining({
        name: 'product_variant_specs_uq',
        synchronize: false,
      }),
    );
    const items = dataSource.getMetadata('order_items');
    expect(items.checks).toContainEqual(
      expect.objectContaining({
        name: 'order_item_one_source_ck',
        expression: 'num_nonnulls(product_variant_id, quote_id) = 1',
      }),
    );
    const payments = dataSource.getMetadata('payment_attempts');
    expect(payments.indices).toContainEqual(
      expect.objectContaining({
        name: 'one_successful_payment_per_order',
        isUnique: true,
        where: "status = 'SUCCEEDED'",
      }),
    );
  });
});
