import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { orderNotificationConfig } from '../orders/notifications/order-notification.config.js';
import { NotificationEmailOutbox } from './notification-email-outbox.entity.js';
import { workflowEmailEligible } from './notification-email-policy.js';
import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import {
  Notification,
  type NotificationType,
  type QuoteNotificationType,
  type RequestNotificationType,
} from './notification.entity.js';
import { orderStatusNotificationText } from './order-status-notification.js';
import type { AdminAdvanceOrderStatus } from '../orders/dto/admin-advance-order.dto.js';
import { RealtimeEvents } from '../realtime/realtime-events.js';

type Notice = { recipientId: string } & (
  | {
      type: 'ORDER_STATUS_CHANGED';
      orderId: string;
      orderStatus: AdminAdvanceOrderStatus;
    }
  | {
      type: RequestNotificationType;
      customRequestId: string;
      reviewCycle: number;
    }
  | {
      type: Exclude<QuoteNotificationType, 'QUOTE_ACCEPTED'>;
      customRequestId: string;
      quoteId: string;
    }
  | {
      type: 'QUOTE_ACCEPTED';
      customRequestId: string;
      quoteId: string;
      orderId: string;
    }
  | { type: 'ORDER_CREATED' | 'ORDER_CANCELLED'; orderId: string }
  | {
      type: 'PAYMENT_FAILED' | 'PAYMENT_SUCCEEDED';
      paymentAttemptId: string;
      orderId: string;
    }
);

const copy: Record<
  Exclude<NotificationType, 'ORDER_STATUS_CHANGED'>,
  [title: string, message: string]
> = {
  REQUEST_SUBMITTED: ['تم استلام طلب التصنيع', 'استلمنا طلب التصنيع الخاص بك.'],
  REQUEST_RESUBMITTED: [
    'تم استلام تحديث طلبك',
    'أعدت إرسال طلب التصنيع بنجاح.',
  ],
  REQUEST_UNDER_REVIEW: [
    'طلبك قيد المراجعة',
    'بدأنا مراجعة طلب التصنيع الخاص بك.',
  ],
  REQUEST_NEEDS_INFO: [
    'نحتاج معلومات إضافية',
    'افتح طلب التصنيع للاطلاع على المعلومات المطلوبة.',
  ],
  REQUEST_REJECTED: [
    'تم رفض طلب التصنيع',
    'يمكنك الاطلاع على سبب الرفض في تفاصيل الطلب.',
  ],
  QUOTE_ISSUED: ['عرض السعر جاهز', 'افتح طلب التصنيع للاطلاع على عرض السعر.'],
  QUOTE_DECLINED: ['تم رفض عرض السعر', 'تم تسجيل رفضك لعرض السعر.'],
  QUOTE_EXPIRED: [
    'انتهت صلاحية عرض السعر',
    'انتهت مهلة قبول عرض السعر لهذا الطلب.',
  ],
  QUOTE_ACCEPTED: ['تم قبول عرض السعر', 'تم إنشاء طلبك وأصبح بانتظار الدفع.'],
  ORDER_CREATED: ['تم إنشاء طلبك', 'طلبك جاهز لإتمام الدفع.'],
  ORDER_CANCELLED: ['تم إلغاء طلبك', 'تم إلغاء الطلب بنجاح.'],
  PAYMENT_FAILED: [
    'تعذّر إتمام الدفع',
    'يمكنك مراجعة حالة الدفع من تفاصيل الطلب.',
  ],
  PAYMENT_SUCCEEDED: ['تم تأكيد طلبك', 'نجحت عملية الدفع وتم تأكيد طلبك.'],
};

function eventKey(notice: Exclude<Notice, { type: 'ORDER_STATUS_CHANGED' }>) {
  const { type } = notice;
  if ('reviewCycle' in notice)
    return `${type}:${notice.customRequestId}:${notice.reviewCycle}`;
  if ('quoteId' in notice) return `${type}:${notice.quoteId}`;
  if ('paymentAttemptId' in notice) return `${type}:${notice.paymentAttemptId}`;
  return `${type}:${notice.orderId}`;
}

@Injectable()
export class NotificationWriter {
  private readonly emailEnabled: boolean;

  constructor(
    config: ConfigService,
    @Optional() private readonly realtime?: RealtimeEvents,
  ) {
    this.emailEnabled = orderNotificationConfig(config).enabled;
  }

  async write(manager: EntityManager, notice: Notice): Promise<void> {
    const orderStatus =
      notice.type === 'ORDER_STATUS_CHANGED' ? notice.orderStatus : null;
    const queueEmail =
      this.emailEnabled &&
      workflowEmailEligible({ type: notice.type, orderStatus });
    const id = randomUUID();
    const inserted = await this.insert(manager, notice, id);
    if (queueEmail && inserted) {
      await manager.insert(NotificationEmailOutbox, { notificationId: id });
    }
    if (inserted) {
      this.realtime?.publish(
        { event: 'notifications.changed', recipientId: notice.recipientId },
        manager.queryRunner,
      );
    }
  }

  private async insert(
    manager: EntityManager,
    notice: Notice,
    id: string,
  ): Promise<boolean> {
    const { recipientId, type } = notice;
    if (type === 'ORDER_STATUS_CHANGED') {
      await manager.insert(Notification, {
        id,
        recipientId,
        type,
        orderId: notice.orderId,
        orderStatus: notice.orderStatus,
        ...orderStatusNotificationText[notice.orderStatus],
      });
      return true;
    }

    const [title, message] = copy[type];
    const rows: { id: string }[] = await manager.query(
      `INSERT INTO notifications
      (id, recipient_id, type, order_id, custom_request_id, quote_id, payment_attempt_id, event_key, title, message)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      ON CONFLICT ON CONSTRAINT notifications_event_uq DO NOTHING RETURNING id`,
      [
        id,
        recipientId,
        type,
        'orderId' in notice ? notice.orderId : null,
        'customRequestId' in notice ? notice.customRequestId : null,
        'quoteId' in notice ? notice.quoteId : null,
        'paymentAttemptId' in notice ? notice.paymentAttemptId : null,
        eventKey(notice),
        title,
        message,
      ],
    );
    return rows.length !== 0;
  }
}
