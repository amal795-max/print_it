import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateNotifications1795824006000 implements MigrationInterface {
  name = 'CreateNotifications1795824006000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE notifications (
        id UUID DEFAULT gen_random_uuid() CONSTRAINT notifications_pkey PRIMARY KEY,
        recipient_id UUID NOT NULL CONSTRAINT notifications_recipient_id_fkey REFERENCES users(id) ON DELETE CASCADE,
        order_id UUID NOT NULL CONSTRAINT notifications_order_id_fkey REFERENCES orders(id) ON DELETE CASCADE,
        type VARCHAR(32) NOT NULL CONSTRAINT notifications_type_check CHECK (type = 'ORDER_STATUS_CHANGED'),
        order_status VARCHAR(24) NOT NULL CONSTRAINT notifications_order_status_check
          CHECK (order_status IN ('IN_PROGRESS','READY_FOR_DELIVERY','SHIPPED','DELIVERED')),
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        read_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        CONSTRAINT notifications_order_status_uq UNIQUE (order_id, order_status)
      );
      CREATE INDEX notifications_recipient_created_idx ON notifications (recipient_id, created_at DESC, id DESC);
      CREATE INDEX notifications_recipient_unread_idx ON notifications (recipient_id, id) WHERE read_at IS NULL;
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE notifications;');
  }
}
