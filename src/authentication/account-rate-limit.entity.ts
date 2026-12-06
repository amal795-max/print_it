import { Check, Column, Entity, Index, PrimaryColumn } from 'typeorm';

@Entity('account_rate_limits')
@Check('account_rate_limits_count_check', 'request_count > 0')
export class AccountRateLimit {
  @PrimaryColumn({
    name: 'bucket_key',
    type: 'bytea',
    primaryKeyConstraintName: 'account_rate_limits_pkey',
  })
  bucketKey!: Buffer;

  @Column({ name: 'request_count', type: 'integer' })
  requestCount!: number;

  @Index('account_rate_limits_expiry_idx')
  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;
}
