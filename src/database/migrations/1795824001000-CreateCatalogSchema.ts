import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCatalogSchema1795824001000 implements MigrationInterface {
  name = 'CreateCatalogSchema1795824001000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE categories (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name VARCHAR(120) NOT NULL,
        slug VARCHAR(140) NOT NULL UNIQUE,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE products (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        category_id UUID REFERENCES categories(id) ON DELETE SET NULL,
        title VARCHAR(180) NOT NULL,
        description TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX products_category_idx ON products (category_id);

      CREATE TABLE product_variants (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        sku VARCHAR(80) NOT NULL UNIQUE,
        material VARCHAR(80) NOT NULL,
        color VARCHAR(80) NOT NULL,
        price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
        unit_cost NUMERIC(12,2) CHECK (unit_cost >= 0),
        currency CHAR(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
        fulfillment_mode VARCHAR(20) NOT NULL CHECK (fulfillment_mode IN ('IN_STOCK','MADE_TO_ORDER')),
        stock_quantity INTEGER NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
        estimated_production_days INTEGER CHECK (estimated_production_days > 0),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT variant_mode_stock_ck CHECK (
          (fulfillment_mode = 'IN_STOCK' AND estimated_production_days IS NULL)
          OR (fulfillment_mode = 'MADE_TO_ORDER' AND stock_quantity = 0 AND estimated_production_days IS NOT NULL)
        )
      );
      CREATE UNIQUE INDEX product_variant_specs_uq ON product_variants
        (product_id, lower(btrim(material)), lower(btrim(color)));
      CREATE INDEX product_variants_product_idx ON product_variants (product_id);

      CREATE TABLE product_images (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
        storage_key TEXT NOT NULL,
        alt_text VARCHAR(180),
        sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX product_images_product_sort_idx ON product_images (product_id, sort_order);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE product_images;
      DROP TABLE product_variants;
      DROP TABLE products;
      DROP TABLE categories;
    `);
  }
}
