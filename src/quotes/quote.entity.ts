import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryColumn,
  type Relation,
} from 'typeorm';
import { User } from '../users/user.entity.js';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';

export type QuoteStatus = 'SENT' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';

@Entity('quotes')
@Index('quotes_status_expiry_idx', ['status', 'expiresAt'])
@Check('quotes_quantity_check', 'quantity BETWEEN 1 AND 100')
@Check('quotes_unit_price_check', 'unit_price >= 0')
@Check('quotes_total_check', 'total >= 0')
@Check('quotes_estimated_cost_check', 'estimated_cost >= 0')
@Check('quotes_currency_check', "currency = 'SYP'")
@Check('quotes_estimated_days_check', 'estimated_days BETWEEN 1 AND 90')
@Check(
  'quotes_status_check',
  "status IN ('SENT','ACCEPTED','DECLINED','EXPIRED')",
)
@Check('quote_math_ck', 'total = unit_price * quantity')
@Check('quote_expiry_after_issue_ck', 'expires_at > created_at')
export class Quote {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'quotes_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'request_id', type: 'uuid' })
  requestId!: string;

  @Column({ name: 'admin_id', type: 'uuid' })
  adminId!: string;

  @Column({ type: 'integer' })
  quantity!: number;

  @Column({ type: 'varchar', length: 100 })
  material!: string;

  @Column({ name: 'unit_price', type: 'numeric', precision: 12, scale: 2 })
  unitPrice!: string;

  @Column({ type: 'numeric', precision: 12, scale: 2 })
  total!: string;

  @Column({
    name: 'estimated_cost',
    type: 'numeric',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  estimatedCost!: string | null;

  @Column({ type: 'char', length: 3, default: 'SYP' })
  currency!: 'SYP';

  @Column({ name: 'estimated_days', type: 'integer' })
  estimatedDays!: number;

  @Column({ type: 'text', nullable: true })
  notes!: string | null;

  @Column({ type: 'varchar', length: 16, default: 'SENT' })
  status!: QuoteStatus;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @OneToOne(() => CustomRequest, (request) => request.quote, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'request_id',
    foreignKeyConstraintName: 'quotes_request_id_fkey',
  })
  request!: Relation<CustomRequest>;

  @ManyToOne(() => User, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'admin_id',
    foreignKeyConstraintName: 'quotes_admin_id_fkey',
  })
  admin!: Relation<User>;
}
