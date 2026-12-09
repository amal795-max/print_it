import { Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { OrderNotificationProducer } from '../orders/notifications/order-notification.producer.js';
import type { Notification } from './notification.entity.js';

type ClaimedNotification = Pick<Notification, 'id' | 'type' | 'orderStatus'> & {
  attempts: number;
};

export class NotificationEmailRelay {
  private readonly logger = new Logger(NotificationEmailRelay.name);

  constructor(
    private readonly database: DataSource,
    private readonly producer: Pick<OrderNotificationProducer, 'enqueue'>,
  ) {}

  async runBatch(): Promise<void> {
    const token = randomUUID();
    const claimed: ClaimedNotification[] = await this.database.query(
      `WITH due AS (
        SELECT notification_id
        FROM notification_email_outbox
        WHERE available_at <= now()
        ORDER BY available_at, notification_id
        LIMIT 10 FOR UPDATE SKIP LOCKED
      ), claimed AS (
        UPDATE notification_email_outbox AS outbox
        SET claim_token = $1, available_at = now() + interval '60 seconds'
        FROM due WHERE outbox.notification_id = due.notification_id
        RETURNING outbox.notification_id, outbox.attempts
      )
      SELECT n.id, n.type, n.order_status AS "orderStatus", claimed.attempts
      FROM claimed JOIN notifications n ON n.id = claimed.notification_id`,
      [token],
    );

    for (const notification of claimed) {
      try {
        await this.producer.enqueue(notification);
      } catch {
        const delay = Math.min(
          300,
          2 ** Math.min(notification.attempts + 1, 9),
        );
        await this.database.query(
          `UPDATE notification_email_outbox
           SET available_at = now() + make_interval(secs => $3), claim_token = NULL,
               attempts = LEAST(attempts::bigint + 1, 2147483647)::int
           WHERE notification_id = $1 AND claim_token = $2`,
          [notification.id, token, delay],
        );
        this.logger.warn(
          `Workflow email enqueue failed for notification ${notification.id}; retry scheduled`,
        );
        continue;
      }

      await this.database.query(
        'DELETE FROM notification_email_outbox WHERE notification_id = $1 AND claim_token = $2',
        [notification.id, token],
      );
    }
  }
}
