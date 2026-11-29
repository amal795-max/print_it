import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCustomManufacturingSchema1795824002000 implements MigrationInterface {
  name = 'CreateCustomManufacturingSchema1795824002000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE custom_requests (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        customer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        source_request_id UUID REFERENCES custom_requests(id) ON DELETE RESTRICT,
        type VARCHAR(20) NOT NULL CHECK (type IN ('BROKEN_PART','FROM_IMAGE')),
        title VARCHAR(180) NOT NULL,
        description TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100),
        measurements_mm JSONB,
        status VARCHAR(20) NOT NULL DEFAULT 'SUBMITTED'
          CHECK (status IN ('SUBMITTED','UNDER_REVIEW','NEEDS_INFO','REJECTED','QUOTED')),
        review_note TEXT,
        rejection_reason TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT custom_not_self_source_ck CHECK (source_request_id IS DISTINCT FROM id),
        CONSTRAINT needs_info_reason_ck CHECK (status <> 'NEEDS_INFO' OR nullif(btrim(review_note),'') IS NOT NULL),
        CONSTRAINT rejected_reason_ck CHECK (status <> 'REJECTED' OR nullif(btrim(rejection_reason),'') IS NOT NULL),
        CONSTRAINT measurements_is_object_ck CHECK
          (measurements_mm IS NULL OR jsonb_typeof(measurements_mm) = 'object')
      );
      CREATE INDEX custom_requests_customer_idx ON custom_requests (customer_id, created_at DESC);
      CREATE INDEX custom_requests_review_queue_idx ON custom_requests (status, created_at DESC);

      CREATE TABLE request_attachments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        request_id UUID NOT NULL REFERENCES custom_requests(id) ON DELETE RESTRICT,
        storage_key TEXT NOT NULL,
        original_filename VARCHAR(255),
        mime_type VARCHAR(80) NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
        size_bytes BIGINT NOT NULL CHECK (size_bytes BETWEEN 1 AND 10485760),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE INDEX request_attachments_request_idx ON request_attachments (request_id);

      CREATE TABLE quotes (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        request_id UUID NOT NULL CONSTRAINT "REL_0c53b33e44ecbc5e82486c076a" UNIQUE REFERENCES custom_requests(id) ON DELETE RESTRICT,
        admin_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100),
        material VARCHAR(100) NOT NULL,
        unit_price NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
        total NUMERIC(12,2) NOT NULL CHECK (total >= 0),
        estimated_cost NUMERIC(12,2) CHECK (estimated_cost >= 0),
        currency CHAR(3) NOT NULL DEFAULT 'SYP' CHECK (currency = 'SYP'),
        estimated_days INTEGER NOT NULL CHECK (estimated_days BETWEEN 1 AND 90),
        notes TEXT,
        status VARCHAR(16) NOT NULL DEFAULT 'SENT'
          CHECK (status IN ('SENT','ACCEPTED','DECLINED','EXPIRED')),
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT quote_math_ck CHECK (total = unit_price * quantity),
        CONSTRAINT quote_expiry_after_issue_ck CHECK (expires_at > created_at)
      );
      CREATE INDEX quotes_status_expiry_idx ON quotes (status, expires_at);
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE quotes;
      DROP TABLE request_attachments;
      DROP TABLE custom_requests;
    `);
  }
}
