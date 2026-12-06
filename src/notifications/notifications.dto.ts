import { Transform } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';
import type { Notification, NotificationType } from './notification.entity.js';

function queryInteger({ value }: { value: unknown }): unknown {
  return typeof value === 'string' && /^\d+$/.test(value)
    ? Number(value)
    : value;
}

export class NotificationsPageQueryDto {
  @Transform(queryInteger)
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  page = 1;

  @Transform(queryInteger)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export interface NotificationResponseDto {
  id: string;
  orderId: string;
  type: NotificationType;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationsPageResponseDto {
  data: NotificationResponseDto[];
  pagination: { page: number; limit: number; total: number };
}

export interface NotificationUnreadCountResponseDto {
  count: number;
}

export interface NotificationsReadAllResponseDto {
  updatedCount: number;
}

export function toNotificationResponse({
  id,
  orderId,
  type,
  title,
  message,
  readAt,
  createdAt,
}: Notification): NotificationResponseDto {
  return {
    id,
    orderId,
    type,
    title,
    message,
    readAt: readAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
  };
}
