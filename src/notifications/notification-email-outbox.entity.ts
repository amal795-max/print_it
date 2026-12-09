import {
  Column,
  Entity,
  Index,
  JoinColumn,
  OneToOne,
  PrimaryColumn,
  type Relation,
} from 'typeorm';
import { Notification } from './notification.entity.js';

@Entity('notification_email_outbox')
@Index('notification_email_outbox_available_idx', [
  'availableAt',
  'notificationId',
])
export class NotificationEmailOutbox {
  @PrimaryColumn({
    name: 'notification_id',
    type: 'uuid',
    primaryKeyConstraintName: 'notification_email_outbox_pkey',
  })
  notificationId!: string;

  @Column({ name: 'available_at', type: 'timestamptz', default: () => 'now()' })
  availableAt!: Date;

  @Column({ name: 'claim_token', type: 'uuid', nullable: true })
  claimToken!: string | null;

  @Column({ type: 'integer', default: 0 })
  attempts!: number;

  @OneToOne(() => Notification, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'notification_id',
    foreignKeyConstraintName: 'notification_email_outbox_notification_fkey',
  })
  notification!: Relation<Notification>;
}
