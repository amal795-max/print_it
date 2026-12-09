import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExtendNotifications1795824008000 implements MigrationInterface {
  name = 'ExtendNotifications1795824008000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE custom_requests ADD COLUMN review_cycle integer NOT NULL DEFAULT 0
        CONSTRAINT custom_requests_review_cycle_check CHECK (review_cycle >= 0);
      ALTER TABLE notifications
        ALTER COLUMN order_id DROP NOT NULL,
        ALTER COLUMN order_status DROP NOT NULL,
        DROP CONSTRAINT notifications_type_check,
        ADD COLUMN custom_request_id uuid CONSTRAINT notifications_custom_request_id_fkey REFERENCES custom_requests(id) ON DELETE CASCADE,
        ADD COLUMN quote_id uuid CONSTRAINT notifications_quote_id_fkey REFERENCES quotes(id) ON DELETE CASCADE,
        ADD COLUMN payment_attempt_id uuid CONSTRAINT notifications_payment_attempt_id_fkey REFERENCES payment_attempts(id) ON DELETE CASCADE,
        ADD COLUMN event_key text,
        ADD CONSTRAINT notifications_event_uq UNIQUE (recipient_id, event_key),
        ADD CONSTRAINT notifications_type_check CHECK (
          CASE WHEN type = 'ORDER_STATUS_CHANGED' THEN
            order_id IS NOT NULL AND order_status IS NOT NULL AND event_key IS NULL
            AND custom_request_id IS NULL AND quote_id IS NULL AND payment_attempt_id IS NULL
          ELSE
            order_status IS NULL AND event_key IS NOT NULL AND CASE
              WHEN type IN ('REQUEST_SUBMITTED','REQUEST_RESUBMITTED','REQUEST_UNDER_REVIEW','REQUEST_NEEDS_INFO','REQUEST_REJECTED') THEN
                custom_request_id IS NOT NULL AND order_id IS NULL AND quote_id IS NULL AND payment_attempt_id IS NULL
              WHEN type IN ('QUOTE_ISSUED','QUOTE_DECLINED','QUOTE_EXPIRED','QUOTE_ACCEPTED') THEN
                custom_request_id IS NOT NULL AND quote_id IS NOT NULL AND payment_attempt_id IS NULL
                AND (order_id IS NOT NULL) = (type = 'QUOTE_ACCEPTED')
              WHEN type IN ('ORDER_CREATED','ORDER_CANCELLED') THEN
                order_id IS NOT NULL AND custom_request_id IS NULL AND quote_id IS NULL AND payment_attempt_id IS NULL
              WHEN type IN ('PAYMENT_FAILED','PAYMENT_SUCCEEDED') THEN
                order_id IS NOT NULL AND payment_attempt_id IS NOT NULL AND custom_request_id IS NULL AND quote_id IS NULL
              ELSE false
            END
          END
        );
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Refuse to discard customer history on downgrade.
    await queryRunner.query(`
      ALTER TABLE notifications
        DROP CONSTRAINT notifications_type_check,
        ADD CONSTRAINT notifications_type_check CHECK (type = 'ORDER_STATUS_CHANGED'),
        ALTER COLUMN order_id SET NOT NULL,
        ALTER COLUMN order_status SET NOT NULL,
        DROP CONSTRAINT notifications_event_uq,
        DROP COLUMN event_key,
        DROP COLUMN payment_attempt_id,
        DROP COLUMN quote_id,
        DROP COLUMN custom_request_id;
      ALTER TABLE custom_requests DROP COLUMN review_cycle;
    `);
  }
}
