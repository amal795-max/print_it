import { Module } from '@nestjs/common';
import { AdminAnalyticsCacheService } from './admin-analytics-cache.service.js';
import { AdminAnalyticsController } from './admin-analytics.controller.js';
import { AdminAnalyticsService } from './admin-analytics.service.js';

@Module({
  controllers: [AdminAnalyticsController],
  providers: [AdminAnalyticsService, AdminAnalyticsCacheService],
})
export class AdminAnalyticsModule {}
