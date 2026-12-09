import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  type Relation,
} from 'typeorm';
import type { AdminAdvanceOrderStatus } from '../orders/dto/admin-advance-order.dto.js';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import { PaymentAttempt } from '../payments/payment-attempt.entity.js';
import { Quote } from '../quotes/quote.entity.js';
import { Order } from '../orders/order.entity.js';
import { User } from '../users/user.entity.js';

export type RequestNotificationType =
  | 'REQUEST_SUBMITTED'
  | 'REQUEST_RESUBMITTED'
  | 'REQUEST_UNDER_REVIEW'
  | 'REQUEST_NEEDS_INFO'
  | 'REQUEST_REJECTED';

export type QuoteNotificationType =
  'QUOTE_ISSUED' | 'QUOTE_DECLINED' | 'QUOTE_EXPIRED' | 'QUOTE_ACCEPTED';

export type NotificationType =
  | 'ORDER_STATUS_CHANGED'
  | RequestNotificationType
  | QuoteNotificationType
  | 'ORDER_CREATED'
  | 'ORDER_CANCELLED'
  | 'PAYMENT_FAILED'
  | 'PAYMENT_SUCCEEDED';

@Entity('notifications')
@Index('notifications_recipient_created_idx', { synchronize: false })
@Index('notifications_recipient_unread_idx', ['recipientId', 'id'], {
  where: 'read_at IS NULL',
})
@Unique('notifications_order_status_uq', ['orderId', 'orderStatus'])
@Unique('notifications_event_uq', ['recipientId', 'eventKey'])
@Check(
  'notifications_type_check',
  `CASE WHEN type = 'ORDER_STATUS_CHANGED' THEN
            order_id IS NOT NULL AND order_status IS NOT NULL AND event_key IS NULL
            AND custom_request_id IS NULL AND quote_id IS NULL AND payment_attempt_id IS NULL
          ELSE
            order_status IS NULL AND event_key IS NOT NULL AND CASE
              WHEN type IN ('REQUEST_SUBMITTED','REQUEST_RESUBMITTED','REQUEST_UNDER_REVIEW','REQUEST_NEEDS_INFO','REQUEST_REJECTED') THEN
                custom_request_id IS NOT NULL AND order_id IS NULL AND quote_id IS NULL AND payment_attempt_id IS NULL
              WHEN type IN ('QUOTE_ISSUED','QUOTE_DECLINED','QUOTE_EXPIRED','QUOTE_ACCEPTED') THEN
                custom_request_id IS NOT NULL AND quote_id IS NOT NULL AND payment_attempt_id IS NULL
                AND (order_id IS NOT NULL) = (type = 'QUOTE_ACCEPTED')
              WHEN type IN ('ORDER_CREATED','ORDER_CANCELLED') THEN
                order_id IS NOT NULL AND custom_request_id IS NULL AND quote_id IS NULL AND payment_attempt_id IS NULL
              WHEN type IN ('PAYMENT_FAILED','PAYMENT_SUCCEEDED') THEN
                order_id IS NOT NULL AND payment_attempt_id IS NOT NULL AND custom_request_id IS NULL AND quote_id IS NULL
              ELSE false
            END
          END`,
)
@Check(
  'notifications_order_status_check',
  "order_status IN ('IN_PROGRESS','READY_FOR_DELIVERY','SHIPPED','DELIVERED')",
)
export class Notification {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'notifications_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'recipient_id', type: 'uuid' })
  recipientId!: string;

  @Column({ name: 'order_id', type: 'uuid', nullable: true })
  orderId!: string | null;

  @Column({ name: 'custom_request_id', type: 'uuid', nullable: true })
  customRequestId!: string | null;

  @Column({ name: 'quote_id', type: 'uuid', nullable: true })
  quoteId!: string | null;

  @Column({ name: 'payment_attempt_id', type: 'uuid', nullable: true })
  paymentAttemptId!: string | null;

  @Column({ name: 'event_key', type: 'text', nullable: true })
  eventKey!: string | null;

  @Column({ type: 'varchar', length: 32 })
  type!: NotificationType;

  @Column({ name: 'order_status', type: 'varchar', length: 24, nullable: true })
  orderStatus!: AdminAdvanceOrderStatus | null;

  @Column({ type: 'text' })
  title!: string;

  @Column({ type: 'text' })
  message!: string;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'recipient_id',
    foreignKeyConstraintName: 'notifications_recipient_id_fkey',
  })
  recipient!: Relation<User>;

  @ManyToOne(() => Order, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'order_id',
    foreignKeyConstraintName: 'notifications_order_id_fkey',
  })
  order!: Relation<Order> | null;

  @ManyToOne(() => CustomRequest, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'custom_request_id',
    foreignKeyConstraintName: 'notifications_custom_request_id_fkey',
  })
  customRequest!: Relation<CustomRequest> | null;

  @ManyToOne(() => Quote, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'quote_id',
    foreignKeyConstraintName: 'notifications_quote_id_fkey',
  })
  quote!: Relation<Quote> | null;

  @ManyToOne(() => PaymentAttempt, { nullable: true, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'payment_attempt_id',
    foreignKeyConstraintName: 'notifications_payment_attempt_id_fkey',
  })
  paymentAttempt!: Relation<PaymentAttempt> | null;
}
