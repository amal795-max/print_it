import { Controller, Get, Req } from '@nestjs/common';
import type { Request } from 'express';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { parseAdminAnalyticsQuery } from './admin-analytics-query.js';
import { AdminAnalyticsService } from './admin-analytics.service.js';

@Controller('admin/analytics')
@Roles(UserRole.ADMIN)
export class AdminAnalyticsController {
  constructor(private readonly analytics: AdminAnalyticsService) {}

  @Get('overview')
  overview(@Req() request: Request) {
    return this.analytics.overview(
      parseAdminAnalyticsQuery(request.originalUrl),
    );
  }
}
