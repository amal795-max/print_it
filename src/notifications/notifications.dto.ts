import { Transform } from 'class-transformer';
import { Equals, IsInt, IsOptional, Max, Min } from 'class-validator';
import type { Notification, NotificationType } from './notification.entity.js';

function queryInteger({ value }: { value: unknown }): unknown {
  return typeof value === 'string' && /^\d+$/.test(value)
    ? Number(value)
    : value;
}

export class NotificationScopeQueryDto {
  @IsOptional()
  @Equals('all')
  scope?: 'all';
}

export class NotificationsPageQueryDto extends NotificationScopeQueryDto {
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
  orderId: string | null;
  customRequestId?: string | null;
  quoteId?: string | null;
  paymentAttemptId?: string | null;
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

export function toNotificationResponse(
  {
    id,
    orderId,
    customRequestId,
    quoteId,
    paymentAttemptId,
    type,
    title,
    message,
    readAt,
    createdAt,
  }: Notification,
  scope?: 'all',
): NotificationResponseDto {
  return {
    id,
    orderId,
    ...(scope === 'all' ? { customRequestId, quoteId, paymentAttemptId } : {}),
    type,
    title,
    message,
    readAt: readAt?.toISOString() ?? null,
    createdAt: createdAt.toISOString(),
  };
}
