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
  type Relation,
} from 'typeorm';
import { CustomRequest } from './custom-request.entity.js';

export type AttachmentMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

@Entity('request_attachments')
@Index('request_attachments_request_idx', ['requestId'])
@Check(
  'request_attachments_mime_type_check',
  "mime_type IN ('image/jpeg','image/png','image/webp')",
)
@Check(
  'request_attachments_size_bytes_check',
  'size_bytes BETWEEN 1 AND 10485760',
)
export class RequestAttachment {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'request_attachments_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'request_id', type: 'uuid' })
  requestId!: string;

  @Column({ name: 'storage_key', type: 'text' })
  storageKey!: string;

  @Column({
    name: 'original_filename',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  originalFilename!: string | null;

  @Column({ name: 'mime_type', type: 'varchar', length: 80 })
  mimeType!: AttachmentMimeType;

  @Column({ name: 'size_bytes', type: 'bigint' })
  sizeBytes!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @ManyToOne(() => CustomRequest, (request) => request.attachments, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'request_id',
    foreignKeyConstraintName: 'request_attachments_request_id_fkey',
  })
  request!: Relation<CustomRequest>;
}
