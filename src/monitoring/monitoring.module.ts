import {
  type DynamicModule,
  type MiddlewareConsumer,
  Module,
  type NestModule,
} from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { MetricsController } from './metrics.controller.js';
import { MetricsMiddleware } from './metrics.middleware.js';
import { MetricsService } from './metrics.service.js';
import { MetricsAccessGuard } from './metrics-access.guard.js';
import { isMetricsEnabled } from './monitoring.env.js';

@Module({})
export class MonitoringModule implements NestModule {
  static register(): DynamicModule {
    if (!isMetricsEnabled()) {
      return {
        module: MonitoringModule,
      };
    }

    return {
      module: MonitoringModule,
      global: true,
      imports: [ConfigModule],
      controllers: [MetricsController],
      providers: [MetricsService, MetricsAccessGuard, MetricsMiddleware],
      exports: [MetricsService],
    };
  }

  configure(consumer: MiddlewareConsumer): void {
    if (!isMetricsEnabled()) return;
    consumer.apply(MetricsMiddleware).forRoutes('*');
  }
}
