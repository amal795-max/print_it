import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Gauge } from 'prom-client';
import { orderNotificationConfig } from '../orders/notifications/order-notification.config.js';
import { orderNotificationQueue } from '../orders/notifications/order-notification.job.js';

const scrapeTimeoutMs = 750;

/**
 * Optional BullMQ gauges for the local order-notification demo queue.
 * Never connects to Redis unless ORDER_NOTIFICATIONS_ENABLED is active.
 */
export class QueueMetricsCollector {
  private readonly logger = new Logger(QueueMetricsCollector.name);

  constructor(
    private readonly config: ConfigService,
    private readonly waiting: Gauge,
    private readonly active: Gauge,
    private readonly completed: Gauge,
    private readonly failed: Gauge,
    private readonly delayed: Gauge,
  ) {}

  async refresh(): Promise<void> {
    const settings = orderNotificationConfig(this.config);
    if (!settings.enabled) {
      this.waiting.set(0);
      this.active.set(0);
      this.completed.set(0);
      this.failed.set(0);
      this.delayed.set(0);
      return;
    }

    const { Redis } = await import('ioredis');
    const { Queue } = await import('bullmq');
    const redis = new Redis({
      ...settings.connection,
      connectTimeout: scrapeTimeoutMs,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      retryStrategy: () => null,
    });
    const queue = new Queue(orderNotificationQueue, {
      connection: redis,
      skipMetasUpdate: true,
    });
    queue.on('error', () => {});
    let timer: NodeJS.Timeout | undefined;
    try {
      const counts = await Promise.race([
        queue.getJobCounts(
          'waiting',
          'active',
          'completed',
          'failed',
          'delayed',
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('queue metrics scrape timed out')),
            scrapeTimeoutMs,
          );
        }),
      ]);
      this.waiting.set(counts.waiting ?? 0);
      this.active.set(counts.active ?? 0);
      this.completed.set(counts.completed ?? 0);
      this.failed.set(counts.failed ?? 0);
      this.delayed.set(counts.delayed ?? 0);
    } catch {
      this.logger.warn(
        'Could not scrape order notification queue metrics; leaving previous gauge values',
      );
    } finally {
      clearTimeout(timer);
      redis.disconnect();
      void queue.close().catch(() => undefined);
    }
  }
}
