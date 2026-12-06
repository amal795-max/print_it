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
import { Order } from '../orders/order.entity.js';
import { User } from '../users/user.entity.js';

export type NotificationType = 'ORDER_STATUS_CHANGED';

@Entity('notifications')
@Index('notifications_recipient_created_idx', { synchronize: false })
@Index('notifications_recipient_unread_idx', ['recipientId', 'id'], {
  where: 'read_at IS NULL',
})
@Unique('notifications_order_status_uq', ['orderId', 'orderStatus'])
@Check('notifications_type_check', "type = 'ORDER_STATUS_CHANGED'")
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

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @Column({ type: 'varchar', length: 32 })
  type!: NotificationType;

  @Column({ name: 'order_status', type: 'varchar', length: 24 })
  orderStatus!: AdminAdvanceOrderStatus;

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

  @ManyToOne(() => Order, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'order_id',
    foreignKeyConstraintName: 'notifications_order_id_fkey',
  })
  order!: Relation<Order>;
}
