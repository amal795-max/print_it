import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateNotificationEmailOutbox1795824009000 implements MigrationInterface {
  name = 'CreateNotificationEmailOutbox1795824009000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE notification_email_outbox (
        notification_id uuid CONSTRAINT notification_email_outbox_pkey PRIMARY KEY
          CONSTRAINT notification_email_outbox_notification_fkey REFERENCES notifications(id) ON DELETE CASCADE,
        available_at timestamptz NOT NULL DEFAULT now(),
        claim_token uuid,
        attempts integer NOT NULL DEFAULT 0
      );
      CREATE INDEX notification_email_outbox_available_idx ON notification_email_outbox (available_at, notification_id);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        LOCK TABLE notification_email_outbox IN ACCESS EXCLUSIVE MODE;
        IF EXISTS (SELECT 1 FROM notification_email_outbox) THEN
          RAISE EXCEPTION 'Dispatch pending notification email before reverting the outbox';
        END IF;
      END $$;
      DROP TABLE notification_email_outbox;
    `);
  }
}
