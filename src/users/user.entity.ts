import {
  Column,
  Check,
  CreateDateColumn,
  Entity,
  Generated,
  Index,
  PrimaryColumn,
  Unique,
} from 'typeorm';
import { UserRole } from '../authentication/roles/user-role.enum.js';

@Entity('users')
@Check('users_role_check', `"role" IN ('CUSTOMER', 'ADMIN')`)
@Check('users_credential_version_check', 'credential_version > 0')
@Index('users_email_ci_uq', { synchronize: false })
@Unique('UQ_users_phone', ['phone'])
export class User {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'PK_users_id',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'full_name', type: 'varchar', length: 150 })
  fullName!: string;

  @Column({ type: 'varchar', length: 255 })
  email!: string;

  @Column({ type: 'varchar', length: 30 })
  phone!: string;

  @Column({ name: 'password_hash', type: 'text', select: false })
  passwordHash!: string;

  @Column({ type: 'varchar', length: 16, default: UserRole.CUSTOMER })
  role!: UserRole;

  @Column({ name: 'is_verified', type: 'boolean', default: false })
  isVerified!: boolean;

  @Column({ name: 'otp_hash', type: 'varchar', nullable: true, select: false })
  otp!: string | null;

  @Column({ name: 'otp_expires_at', type: 'timestamptz', nullable: true })
  otpExpiresAt!: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;

  @Column({ name: 'credential_version', type: 'integer', default: 1 })
  credentialVersion!: number;
}
