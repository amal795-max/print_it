import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCustomRequestMessages1795824010000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE custom_request_messages (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        custom_request_id UUID NOT NULL REFERENCES custom_requests(id) ON DELETE CASCADE,
        sender_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
        sender_role VARCHAR(16) NOT NULL,
        client_message_id UUID NOT NULL,
        text TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
        CONSTRAINT custom_request_messages_role_ck CHECK (sender_role IN ('CUSTOMER','ADMIN')),
        CONSTRAINT custom_request_messages_text_ck CHECK (char_length(text) BETWEEN 1 AND 2000),
        CONSTRAINT custom_request_messages_idempotency_uq UNIQUE (custom_request_id, sender_id, client_message_id)
      );
      CREATE INDEX custom_request_messages_page_idx
        ON custom_request_messages (custom_request_id, created_at DESC, id DESC);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE custom_request_messages;');
  }
}
