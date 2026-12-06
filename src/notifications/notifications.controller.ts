import {
  BadRequestException,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { NotificationsPageQueryDto } from './notifications.dto.js';
import { NotificationsService } from './notifications.service.js';

const notificationIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException('Notification not found'),
});

function rejectBody(request: Request): void {
  if (
    Number(request.headers['content-length']) > 0 ||
    request.headers['transfer-encoding'] !== undefined
  ) {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      details: {
        fields: [
          {
            field: 'body',
            code: 'UNEXPECTED_FIELD',
            message: 'Unexpected request body',
          },
        ],
      },
    });
  }
}

@Controller('notifications')
@UseGuards(AuthGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser('id') recipientId: string,
    @Query() query: NotificationsPageQueryDto,
  ) {
    return this.notifications.list(recipientId, query);
  }

  @Get('unread-count')
  @Header('Cache-Control', 'private, no-store')
  unreadCount(@CurrentUser('id') recipientId: string) {
    return this.notifications.unreadCount(recipientId);
  }

  @Patch('read-all')
  @Header('Cache-Control', 'private, no-store')
  markAllRead(@CurrentUser('id') recipientId: string, @Req() request: Request) {
    rejectBody(request);
    return this.notifications.markAllRead(recipientId);
  }

  @Patch(':id/read')
  @Header('Cache-Control', 'private, no-store')
  markRead(
    @CurrentUser('id') recipientId: string,
    @Param('id', notificationIdPipe) id: string,
    @Req() request: Request,
  ) {
    rejectBody(request);
    return this.notifications.markRead(recipientId, id);
  }
}
