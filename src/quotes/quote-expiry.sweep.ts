import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Between, DataSource } from 'typeorm';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import { NotificationWriter } from '../notifications/notification-writer.js';
import { Quote } from './quote.entity.js';

@Injectable()
export class QuoteExpirySweep
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(QuoteExpirySweep.name);
  private timer?: ReturnType<typeof setInterval>;
  private pending?: Promise<void>;

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly notificationWriter: NotificationWriter,
  ) {}

  onApplicationBootstrap() {
    const value = this.config.get<string>('QUOTE_EXPIRY_NOTIFICATIONS_FROM');
    if (!value) return;
    const cutoff = new Date(value);
    if (
      !/^\d{4}-\d{2}-\d{2}T.*Z$/.test(value) ||
      !Number.isFinite(cutoff.getTime())
    ) {
      this.logger.error(
        'QUOTE_EXPIRY_NOTIFICATIONS_FROM must be a UTC ISO timestamp',
      );
      return;
    }
    const tick = () => {
      if (this.pending) return;
      this.pending = this.runBatch(cutoff)
        .catch(() =>
          this.logger.error('Quote expiry batch failed and will be retried'),
        )
        .finally(() => {
          this.pending = undefined;
        });
    };
    this.timer = setInterval(tick, 30_000);
    this.timer.unref();
    tick();
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.pending;
  }

  async runBatch(cutoff: Date, now = new Date()): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const quotes = await manager
        .createQueryBuilder(Quote, 'quote')
        .where({ status: 'SENT', expiresAt: Between(cutoff, now) })
        .orderBy('quote.expiresAt', 'ASC')
        .addOrderBy('quote.id', 'ASC')
        .limit(50)
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .getMany();

      for (const quote of quotes) {
        const request = await manager.findOneByOrFail(CustomRequest, {
          id: quote.requestId,
        });
        await manager.update(Quote, quote.id, { status: 'EXPIRED' });
        await this.notificationWriter.write(manager, {
          type: 'QUOTE_EXPIRED',
          recipientId: request.customerId,
          customRequestId: request.id,
          quoteId: quote.id,
        });
      }
    });
  }
}
