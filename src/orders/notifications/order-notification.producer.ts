import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { orderNotificationConfig } from './order-notification.config.js';
import {
  orderNotificationJob,
  orderNotificationJobId,
  orderNotificationJobOptions,
  orderNotificationQueue,
  type OrderStatusTransition,
} from './order-notification.job.js';

const enqueueTimeoutMs = 1_000;

@Injectable()
export class OrderNotificationProducer {
  private readonly logger = new Logger(OrderNotificationProducer.name);
  private readonly settings: ReturnType<typeof orderNotificationConfig>;

  constructor(config: ConfigService) {
    this.settings = orderNotificationConfig(config);
    if (this.settings.invalidRedis) {
      this.logger.warn(
        'Order notifications disabled: explicit loopback Redis host and port are required',
      );
    }
  }

  async enqueue(transition: OrderStatusTransition): Promise<void> {
    if (!this.settings.enabled) return;

    const jobId = orderNotificationJobId(transition);
    let redis: Redis | undefined;
    let queue: Queue<OrderStatusTransition> | undefined;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Error('enqueue timed out');
    try {
      // An independent connection lets a timed-out transition disconnect without affecting other writes.
      redis = new Redis({
        ...this.settings.connection,
        connectTimeout: enqueueTimeoutMs,
        enableOfflineQueue: false,
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
      });
      queue = new Queue<OrderStatusTransition>(orderNotificationQueue, {
        connection: redis,
        skipMetasUpdate: true,
      });
      // Report failures once per transition without passing through raw Redis errors.
      queue.on('error', () => {});
      await Promise.race([
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(timeout), enqueueTimeoutMs);
        }),
        queue.add(orderNotificationJob, transition, {
          ...orderNotificationJobOptions,
          jobId,
        }),
      ]);
    } catch (error) {
      const outcome = error === timeout ? 'timed out' : 'failed';
      this.logger.warn(
        `Order notification enqueue ${outcome} for ${jobId}; order status committed`,
      );
    } finally {
      clearTimeout(timer);
      redis?.disconnect();
      void queue?.close().catch(() => {
        this.logger.warn(
          'Order notification producer could not close the queue',
        );
      });
    }
  }
}
