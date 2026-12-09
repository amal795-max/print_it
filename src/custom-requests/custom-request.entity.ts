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
  OneToOne,
  PrimaryColumn,
  type Relation,
} from 'typeorm';
import { User } from '../users/user.entity.js';
import type { Quote } from '../quotes/quote.entity.js';
import type { RequestAttachment } from './request-attachment.entity.js';

export const MAX_PREFERENCE_LENGTH = 120;

export type CustomRequestType = 'BROKEN_PART' | 'FROM_IMAGE';
export type CustomRequestStatus =
  'SUBMITTED' | 'UNDER_REVIEW' | 'NEEDS_INFO' | 'REJECTED' | 'QUOTED';

export interface MeasurementsMm {
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  thicknessMm?: number;
  holeDiameterMm?: number;
  notes?: string;
}

@Entity('custom_requests')
@Index('custom_requests_customer_idx', { synchronize: false })
@Index('custom_requests_review_queue_idx', { synchronize: false })
@Check('custom_requests_type_check', "type IN ('BROKEN_PART','FROM_IMAGE')")
@Check('custom_requests_quantity_check', 'quantity BETWEEN 1 AND 100')
@Check(
  'custom_requests_status_check',
  "status IN ('SUBMITTED','UNDER_REVIEW','NEEDS_INFO','REJECTED','QUOTED')",
)
@Check('custom_requests_review_cycle_check', 'review_cycle >= 0')
@Check('custom_not_self_source_ck', 'source_request_id IS DISTINCT FROM id')
@Check(
  'needs_info_reason_ck',
  "status <> 'NEEDS_INFO' OR nullif(btrim(review_note),'') IS NOT NULL",
)
@Check(
  'rejected_reason_ck',
  "status <> 'REJECTED' OR nullif(btrim(rejection_reason),'') IS NOT NULL",
)
@Check(
  'measurements_is_object_ck',
  "measurements_mm IS NULL OR jsonb_typeof(measurements_mm) = 'object'",
)
export class CustomRequest {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'custom_requests_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'customer_id', type: 'uuid' })
  customerId!: string;

  @Column({ name: 'source_request_id', type: 'uuid', nullable: true })
  sourceRequestId!: string | null;

  @Column({ type: 'varchar', length: 20 })
  type!: CustomRequestType;

  @Column({ type: 'varchar', length: 180 })
  title!: string;

  @Column({ type: 'text' })
  description!: string;

  @Column({ type: 'integer' })
  quantity!: number;

  @Column({
    name: 'preferred_material',
    type: 'varchar',
    length: MAX_PREFERENCE_LENGTH,
    nullable: true,
  })
  preferredMaterial!: string | null;

  @Column({
    name: 'preferred_color',
    type: 'varchar',
    length: MAX_PREFERENCE_LENGTH,
    nullable: true,
  })
  preferredColor!: string | null;

  @Column({ name: 'measurements_mm', type: 'jsonb', nullable: true })
  measurementsMm!: MeasurementsMm | null;

  @Column({ type: 'varchar', length: 20, default: 'SUBMITTED' })
  status!: CustomRequestStatus;

  @Column({ name: 'review_cycle', type: 'integer', default: 0 })
  reviewCycle!: number;

  @Column({ name: 'review_note', type: 'text', nullable: true })
  reviewNote!: string | null;

  @Column({ name: 'rejection_reason', type: 'text', nullable: true })
  rejectionReason!: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;

  @ManyToOne(() => User, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'customer_id',
    foreignKeyConstraintName: 'custom_requests_customer_id_fkey',
  })
  customer!: Relation<User>;

  @ManyToOne(() => CustomRequest, (request) => request.reorders, {
    nullable: true,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'source_request_id',
    foreignKeyConstraintName: 'custom_requests_source_request_id_fkey',
  })
  sourceRequest!: Relation<CustomRequest> | null;

  @OneToMany(() => CustomRequest, (request) => request.sourceRequest)
  reorders!: Relation<CustomRequest[]>;

  @OneToMany(
    'RequestAttachment',
    (attachment: RequestAttachment) => attachment.request,
  )
  attachments!: Relation<RequestAttachment[]>;

  @OneToOne('Quote', (quote: Quote) => quote.request)
  quote!: Relation<Quote> | null;
}
