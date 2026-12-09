import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, type Repository } from 'typeorm';
import { RealtimeEvents } from '../realtime/realtime-events.js';
import { Notification } from './notification.entity.js';
import {
  toNotificationResponse,
  type NotificationResponseDto,
  type NotificationsPageQueryDto,
  type NotificationsPageResponseDto,
  type NotificationsReadAllResponseDto,
  type NotificationUnreadCountResponseDto,
} from './notifications.dto.js';

function inbox(recipientId: string, scope?: 'all') {
  return scope === 'all'
    ? { recipientId }
    : { recipientId, type: 'ORDER_STATUS_CHANGED' as const };
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification)
    private readonly notifications: Repository<Notification>,
    @Optional() private readonly realtime?: RealtimeEvents,
  ) {}

  async list(
    recipientId: string,
    { page, limit, scope }: NotificationsPageQueryDto,
  ): Promise<NotificationsPageResponseDto> {
    const [rows, total] = await this.notifications.findAndCount({
      where: inbox(recipientId, scope),
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      data: rows.map((row) => toNotificationResponse(row, scope)),
      pagination: { page, limit, total },
    };
  }

  async unreadCount(
    recipientId: string,
    scope?: 'all',
  ): Promise<NotificationUnreadCountResponseDto> {
    return {
      count: await this.notifications.countBy({
        ...inbox(recipientId, scope),
        readAt: IsNull(),
      }),
    };
  }

  async markRead(
    recipientId: string,
    id: string,
    scope?: 'all',
  ): Promise<NotificationResponseDto> {
    const where = { id, ...inbox(recipientId, scope) };
    // PostgreSQL rechecks the unread predicate after waiting for a concurrent writer.
    const result = await this.notifications.update(
      { ...where, readAt: IsNull() },
      { readAt: () => 'statement_timestamp()' },
    );
    if (result.affected)
      this.realtime?.publish({ event: 'notifications.changed', recipientId });
    const row = await this.notifications.findOneBy(where);
    if (!row) throw new NotFoundException('Notification not found');
    return toNotificationResponse(row, scope);
  }

  async markAllRead(
    recipientId: string,
    scope?: 'all',
  ): Promise<NotificationsReadAllResponseDto> {
    const result = await this.notifications.update(
      { ...inbox(recipientId, scope), readAt: IsNull() },
      { readAt: () => 'statement_timestamp()' },
    );
    if (result.affected)
      this.realtime?.publish({ event: 'notifications.changed', recipientId });
    return { updatedCount: result.affected ?? 0 };
  }
}
