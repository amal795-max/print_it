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
import type { UserRole } from '../authentication/roles/user-role.enum.js';
import { User } from '../users/user.entity.js';
import { CustomRequest } from './custom-request.entity.js';

@Entity('custom_request_messages')
@Index('custom_request_messages_page_idx', { synchronize: false })
@Unique('custom_request_messages_idempotency_uq', [
  'customRequestId',
  'senderId',
  'clientMessageId',
])
@Check('custom_request_messages_role_ck', "sender_role IN ('CUSTOMER','ADMIN')")
@Check(
  'custom_request_messages_text_ck',
  'char_length(text) BETWEEN 1 AND 2000',
)
export class CustomRequestMessage {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'custom_request_messages_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'custom_request_id', type: 'uuid' })
  customRequestId!: string;

  @Column({ name: 'sender_id', type: 'uuid' })
  senderId!: string;

  @Column({ name: 'sender_role', type: 'varchar', length: 16 })
  senderRole!: UserRole;

  @Column({ name: 'client_message_id', type: 'uuid' })
  clientMessageId!: string;

  @Column({ type: 'text' })
  text!: string;

  @CreateDateColumn({
    name: 'created_at',
    type: 'timestamptz',
    default: () => 'clock_timestamp()',
  })
  createdAt!: Date;

  @ManyToOne(() => CustomRequest, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'custom_request_id',
    foreignKeyConstraintName: 'custom_request_messages_custom_request_id_fkey',
  })
  request!: Relation<CustomRequest>;

  @ManyToOne(() => User, { nullable: false, onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'sender_id',
    foreignKeyConstraintName: 'custom_request_messages_sender_id_fkey',
  })
  sender!: Relation<User>;
}
