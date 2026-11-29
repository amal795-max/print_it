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
import { Order } from '../orders/order.entity.js';

export type PaymentAttemptStatus = 'SUCCEEDED' | 'FAILED';

@Entity('payment_attempts')
@Index('one_successful_payment_per_order', ['orderId'], {
  unique: true,
  where: "status = 'SUCCEEDED'",
})
@Index('payment_attempts_order_created_idx', { synchronize: false })
@Check('payment_attempts_status_check', "status IN ('SUCCEEDED','FAILED')")
@Check('payment_attempts_amount_check', 'amount >= 0')
@Check('payment_attempts_currency_check', "currency = 'SYP'")
@Check('failed_reason_ck', "status <> 'FAILED' OR failure_reason IS NOT NULL")
@Unique('payment_order_idem_uq', ['orderId', 'idempotencyKey'])
export class PaymentAttempt {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'payment_attempts_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @Column({ type: 'varchar', length: 16 })
  status!: PaymentAttemptStatus;

  @Column({ type: 'numeric', precision: 12, scale: 2 })
  amount!: string;

  @Column({ type: 'char', length: 3, default: 'SYP' })
  currency!: 'SYP';

  @Column({ name: 'idempotency_key', type: 'varchar', length: 120 })
  idempotencyKey!: string;

  @Column({
    name: 'failure_reason',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  failureReason!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @ManyToOne(() => Order, (order) => order.paymentAttempts, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'order_id',
    foreignKeyConstraintName: 'payment_attempts_order_id_fkey',
  })
  order!: Relation<Order>;
}
