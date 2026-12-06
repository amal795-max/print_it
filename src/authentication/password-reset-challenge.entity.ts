import {
  Check,
  Column,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
} from 'typeorm';
import { User } from '../users/user.entity.js';

@Entity('password_reset_challenges')
@Check(
  'password_reset_challenges_digest_check',
  'octet_length(code_digest) = 32',
)
@Check('password_reset_challenges_expiry_check', 'expires_at > issued_at')
@Check('password_reset_challenges_attempts_check', 'attempts BETWEEN 0 AND 5')
@Check(
  'password_reset_challenges_delivery_check',
  'NOT delivered OR code_digest IS NOT NULL',
)
export class PasswordResetChallenge {
  @PrimaryColumn({
    name: 'user_id',
    type: 'uuid',
    primaryKeyConstraintName: 'password_reset_challenges_pkey',
  })
  userId!: string;

  @OneToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'password_reset_challenges_user_id_fkey',
  })
  user!: User;

  @Column({ name: 'challenge_id', type: 'uuid' })
  challengeId!: string;

  @Column({ name: 'code_digest', type: 'bytea', nullable: true, select: false })
  codeDigest!: Buffer | null;

  @Column({ name: 'issued_at', type: 'timestamptz' })
  issuedAt!: Date;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ type: 'smallint', default: 0 })
  attempts!: number;

  @Column({ type: 'boolean', default: false })
  delivered!: boolean;
}
