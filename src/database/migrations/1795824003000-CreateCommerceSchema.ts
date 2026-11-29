import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCommerceSchema1795824003000 implements MigrationInterface {
  name = 'CreateCommerceSchema1795824003000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE orders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        customer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        source VARCHAR(12) NOT NULL CHECK (source IN ('CATALOG','CUSTOM')),
        status VARCHAR(24) NOT NULL DEFAULT 'PENDING_PAYMENT'
          CHECK (status IN ('PENDING_PAYMENT','CONFIRMED','IN_PROGRESS',
                           'READY_FOR_DELIVERY','SHIPPED','DELIVERED','CANCELLED')),
        shipping_address JSONB NOT NULL CHECK (jsonb_typeof(shipping_address) = 'object'),
        subtotal NUMERIC(12,2) NOT NULL CHECK (subtotal >= 0),
        shipping_fee NUMERIC(12,2) NOT NULL CHECK (shipping_fee >= 0),
        total NUMERIC(12,2) NOT NULL CHECK (total >= 0),
        currency CHAR(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
        idempotency_key VARCHAR(120),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT order_math_ck CHECK (total = subtotal + shipping_fee),
        CONSTRAINT order_customer_idem_uq UNIQUE (customer_id, idempotency_key)
      );
      CREATE INDEX orders_customer_created_idx ON orders (customer_id, created_at DESC);
      CREATE INDEX orders_status_created_idx ON orders (status, created_at DESC);

      CREATE TABLE order_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
        product_variant_id UUID REFERENCES product_variants(id) ON DELETE RESTRICT,
        quote_id UUID CONSTRAINT "REL_a8f5a693afa8e527e2bd700c64" UNIQUE REFERENCES quotes(id) ON DELETE RESTRICT,
        title_snapshot VARCHAR(180) NOT NULL,
        material_snapshot VARCHAR(100),
        color_snapshot VARCHAR(80),
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
        line_total NUMERIC(12,2) NOT NULL CHECK (line_total >= 0),
        estimated_cost NUMERIC(12,2) CHECK (estimated_cost >= 0),
        fulfillment_mode VARCHAR(20) NOT NULL CHECK (fulfillment_mode IN ('IN_STOCK','MADE_TO_ORDER')),
        estimated_production_days INTEGER CHECK (estimated_production_days > 0),
        CONSTRAINT order_item_one_source_ck CHECK (num_nonnulls(product_variant_id, quote_id) = 1),
        CONSTRAINT order_item_math_ck CHECK (line_total = unit_price * quantity),
        CONSTRAINT custom_made_to_order_ck CHECK (quote_id IS NULL OR fulfillment_mode = 'MADE_TO_ORDER'),
        CONSTRAINT order_variant_once_uq UNIQUE (order_id, product_variant_id)
      );
      CREATE INDEX order_items_order_idx ON order_items (order_id);

      CREATE TABLE payment_attempts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
        status VARCHAR(16) NOT NULL CHECK (status IN ('SUCCEEDED','FAILED')),
        amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
        currency CHAR(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
        idempotency_key VARCHAR(120) NOT NULL,
        failure_reason VARCHAR(100),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT payment_order_idem_uq UNIQUE (order_id, idempotency_key),
        CONSTRAINT failed_reason_ck CHECK (status <> 'FAILED' OR failure_reason IS NOT NULL)
      );
      CREATE UNIQUE INDEX one_successful_payment_per_order ON payment_attempts (order_id)
        WHERE status = 'SUCCEEDED';
      CREATE INDEX payment_attempts_order_created_idx ON payment_attempts (order_id, created_at DESC);

      CREATE TABLE order_item_reviews (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        order_item_id UUID NOT NULL CONSTRAINT "REL_92cf140c06f7fda07f349fe7e5" UNIQUE REFERENCES order_items(id) ON DELETE RESTRICT,
        customer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
        comment TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE order_item_reviews;
      DROP TABLE payment_attempts;
      DROP TABLE order_items;
      DROP TABLE orders;
    `);
  }
}
