import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryColumn,
  Unique,
  type Relation,
} from 'typeorm';
import { User } from '../users/user.entity.js';
import type { OrderItem } from './order-item.entity.js';
import type { PaymentAttempt } from '../payments/payment-attempt.entity.js';

export type OrderSource = 'CATALOG' | 'CUSTOM';
export type OrderStatus =
  | 'PENDING_PAYMENT'
  | 'CONFIRMED'
  | 'IN_PROGRESS'
  | 'READY_FOR_DELIVERY'
  | 'SHIPPED'
  | 'DELIVERED'
  | 'CANCELLED';

export type ShippingAddressSnapshot = {
  recipientName: string;
  phone: string;
  city: string;
  details: string;
} & (
  | { latitude: number; longitude: number }
  | { latitude?: never; longitude?: never }
);

@Entity('orders')
@Index('orders_customer_created_idx', { synchronize: false })
@Index('orders_status_created_idx', { synchronize: false })
@Check('orders_source_check', "source IN ('CATALOG','CUSTOM')")
@Check(
  'orders_status_check',
  "status IN ('PENDING_PAYMENT','CONFIRMED','IN_PROGRESS','READY_FOR_DELIVERY','SHIPPED','DELIVERED','CANCELLED')",
)
@Check(
  'orders_shipping_address_check',
  "jsonb_typeof(shipping_address) = 'object'",
)
@Check('orders_subtotal_check', 'subtotal >= 0')
@Check('orders_shipping_fee_check', 'shipping_fee >= 0')
@Check('orders_total_check', 'total >= 0')
@Check('orders_currency_check', "currency = 'SYP'")
@Check('order_math_ck', 'total = subtotal + shipping_fee')
@Unique('order_customer_idem_uq', ['customerId', 'idempotencyKey'])
export class Order {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'orders_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @Column({ type: 'varchar', length: 12 })
  source!: OrderSource;

  @Column({ type: 'varchar', length: 24, default: 'PENDING_PAYMENT' })
  status!: OrderStatus;

  @Column({ name: 'shipping_address', type: 'jsonb' })
  shippingAddress!: ShippingAddressSnapshot;

  @Column({ type: 'numeric', precision: 12, scale: 2 })
  subtotal!: string;

  @Column({ name: 'shipping_fee', type: 'numeric', precision: 12, scale: 2 })
  shippingFee!: string;

  @Column({ type: 'numeric', precision: 12, scale: 2 })
  total!: string;

  @Column({ type: 'char', length: 3, default: 'SYP' })
  currency!: 'SYP';

  @Column({
    name: 'idempotency_key',
    type: 'varchar',
    length: 120,
    nullable: true,
  })
  idempotencyKey!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;

  @ManyToOne(() => User, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'customer_id',
    foreignKeyConstraintName: 'orders_customer_id_fkey',
  })
  customer!: Relation<User>;

  @OneToMany('OrderItem', (item: OrderItem) => item.order)
  items!: Relation<OrderItem[]>;

  @OneToMany('PaymentAttempt', (attempt: PaymentAttempt) => attempt.order)
  paymentAttempts!: Relation<PaymentAttempt[]>;
}
