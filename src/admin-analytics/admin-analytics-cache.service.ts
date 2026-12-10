import {
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { createClient } from 'redis';
import { MetricsService } from '../monitoring/metrics.service.js';
import { readAdminAnalyticsCacheConfig } from './admin-analytics-cache.config.js';
import type { AdminAnalyticsQuery } from './admin-analytics-query.js';

const keyNamespace = 'print_it:admin_analytics:overview:v1';

@Injectable()
export class AdminAnalyticsCacheService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly client?: ReturnType<typeof createClient>;
  private readonly databaseScope: string;
  private readonly ttlMilliseconds: number;

  constructor(
    config: ConfigService,
    @Optional() private readonly metrics?: MetricsService,
  ) {
    const { enabled, ttlSeconds } = readAdminAnalyticsCacheConfig(config);
    this.ttlMilliseconds = ttlSeconds * 1000;
    this.databaseScope = JSON.stringify([
      config.get<string>('DB_HOST', 'localhost'),
      Number(config.get<string>('DB_PORT', '5432')),
      config.get<string>('DB_NAME', 'print_it_db'),
    ]);

    if (enabled) {
      this.client = createClient({
        socket: {
          host: config.get<string>('REDIS_HOST', 'localhost'),
          port: Number(config.get<string>('REDIS_PORT', '6379')),
          connectTimeout: 500,
        },
        password: config.get<string>('REDIS_PASSWORD') || undefined,
        disableOfflineQueue: true,
        commandsQueueMaxLength: 64,
        commandOptions: { timeout: 50, rejectInFlight: true },
      });
      // Requests count lookup/write failures in metrics. Socket errors may contain connection details.
      this.client.on('error', () => undefined);
    }
  }

  onModuleInit(): void {
    // Redis availability must not delay startup or PostgreSQL reads.
    void this.client?.connect().catch(() => undefined);
  }

  onModuleDestroy(): void {
    if (this.client?.isOpen) this.client.destroy();
  }

  async getOrLoad<T extends { generatedAt: string }>(
    query: AdminAnalyticsQuery,
    load: () => Promise<T>,
  ): Promise<T> {
    if (!this.client) return load();

    const key = this.key(query);
    try {
      const cached = await this.client.get(key);
      if (cached !== null) {
        const response = JSON.parse(cached) as T | null;
        if (typeof response?.generatedAt !== 'string') {
          throw new Error('Invalid cached analytics response');
        }
        this.metrics?.countAnalyticsCache('hit');
        return response;
      }
      this.metrics?.countAnalyticsCache('miss');
    } catch {
      this.metrics?.countAnalyticsCache('error');
      return load();
    }

    // Anchor expiry before SQL so a slow query or delayed write cannot extend the snapshot lifetime.
    const expiresAt = Date.now() + this.ttlMilliseconds;
    const response = await load();
    if (Date.now() >= expiresAt) return response;
    try {
      // Keep the first fill if concurrent PostgreSQL reads complete out of order.
      await this.client.set(key, JSON.stringify(response), {
        expiration: { type: 'PXAT', value: expiresAt },
        condition: 'NX',
      });
    } catch {
      this.metrics?.countAnalyticsCache('error');
    }
    return response;
  }

  private key({
    from,
    to,
    groupBy,
    lowStockThreshold,
  }: AdminAnalyticsQuery): string {
    const hash = createHash('sha256')
      .update(
        JSON.stringify([
          this.databaseScope,
          from,
          to,
          groupBy,
          lowStockThreshold,
        ]),
      )
      .digest('hex');
    return `${keyNamespace}:${hash}`;
  }
}
