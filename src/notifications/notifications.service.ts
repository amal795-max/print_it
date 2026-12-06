import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, type Repository } from 'typeorm';
import { Notification } from './notification.entity.js';
import {
  toNotificationResponse,
  type NotificationResponseDto,
  type NotificationsPageQueryDto,
  type NotificationsPageResponseDto,
  type NotificationsReadAllResponseDto,
  type NotificationUnreadCountResponseDto,
} from './notifications.dto.js';

@Injectable()
export class NotificationsService {
  constructor(
    @InjectRepository(Notification)
    private readonly notifications: Repository<Notification>,
  ) {}

  async list(
    recipientId: string,
    { page, limit }: NotificationsPageQueryDto,
  ): Promise<NotificationsPageResponseDto> {
    const [rows, total] = await this.notifications.findAndCount({
      where: { recipientId },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      data: rows.map(toNotificationResponse),
      pagination: { page, limit, total },
    };
  }

  async unreadCount(
    recipientId: string,
  ): Promise<NotificationUnreadCountResponseDto> {
    return {
      count: await this.notifications.countBy({
        recipientId,
        readAt: IsNull(),
      }),
    };
  }

  async markRead(
    recipientId: string,
    id: string,
  ): Promise<NotificationResponseDto> {
    const scope = { id, recipientId };
    // PostgreSQL rechecks the unread predicate after waiting for a concurrent writer.
    await this.notifications.update(
      { ...scope, readAt: IsNull() },
      { readAt: () => 'statement_timestamp()' },
    );
    const row = await this.notifications.findOneBy(scope);
    if (!row) throw new NotFoundException('Notification not found');
    return toNotificationResponse(row);
  }

  async markAllRead(
    recipientId: string,
  ): Promise<NotificationsReadAllResponseDto> {
    const result = await this.notifications.update(
      { recipientId, readAt: IsNull() },
      { readAt: () => 'statement_timestamp()' },
    );
    return { updatedCount: result.affected ?? 0 };
  }
}
