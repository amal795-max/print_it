import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { Notification } from '../../notifications/notification.entity.js';
import { workflowEmailEligible } from '../../notifications/notification-email-policy.js';
import { orderNotificationConfig } from './order-notification.config.js';
import {
  orderNotificationJobOptions,
  orderNotificationQueue,
  workflowNotificationJob,
  workflowNotificationJobId,
  type NotificationEmailJob,
} from './order-notification.job.js';

const enqueueTimeoutMs = 1_000;

export class OrderNotificationProducer {
  private readonly settings: ReturnType<typeof orderNotificationConfig>;

  constructor(config: ConfigService) {
    this.settings = orderNotificationConfig(config);
  }

  async enqueue(
    notification: Pick<Notification, 'id' | 'type' | 'orderStatus'>,
  ): Promise<void> {
    if (!workflowEmailEligible(notification)) return;
    if (!this.settings.enabled)
      throw new Error('Workflow email queue is disabled');

    const timeout = new Error('Workflow email enqueue timed out');
    const redis = new Redis({
      ...this.settings.connection,
      connectTimeout: enqueueTimeoutMs,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
    });
    const queue = new Queue<NotificationEmailJob>(orderNotificationQueue, {
      connection: redis,
      skipMetasUpdate: true,
    });
    queue.on('error', () => {});
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(timeout), enqueueTimeoutMs);
        }),
        queue.add(
          workflowNotificationJob,
          { notificationId: notification.id },
          {
            ...orderNotificationJobOptions,
            jobId: workflowNotificationJobId(notification.id),
          },
        ),
      ]);
    } finally {
      clearTimeout(timer);
      redis.disconnect();
      void queue.close().catch(() => undefined);
    }
  }
}
