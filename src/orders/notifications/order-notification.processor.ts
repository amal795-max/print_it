import { Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { isEmail, isUUID } from 'class-validator';
import type { Repository } from 'typeorm';
import { UserRole } from '../../authentication/roles/user-role.enum.js';
import type { Notification } from '../../notifications/notification.entity.js';
import { workflowEmailEligible } from '../../notifications/notification-email-policy.js';
import type { User } from '../../users/user.entity.js';
import { isAdminOrderTransition } from '../order-status.transitions.js';
import type { Order } from '../order.entity.js';
import {
  orderNotificationJob,
  orderNotificationJobId,
  workflowNotificationJob,
  workflowNotificationJobId,
  type NotificationEmailJob,
} from './order-notification.job.js';

type NotificationMail = { to: string; subject: string; text: string };

export function validNotificationJobId(job?: Job<NotificationEmailJob>) {
  const data = job?.data;
  if (!data || typeof data !== 'object') return;
  if ('notificationId' in data) {
    if (
      job.name === workflowNotificationJob &&
      isUUID(data.notificationId) &&
      job.id === workflowNotificationJobId(data.notificationId)
    )
      return job.id;
    return;
  }
  if (
    job.name === orderNotificationJob &&
    isUUID(data.orderId) &&
    isAdminOrderTransition(data.from, data.to, true) &&
    job.id === orderNotificationJobId(data)
  )
    return job.id;
}

export function createOrderNotificationProcessor(
  orders: Pick<Repository<Order>, 'findOne'>,
  notifications: Pick<Repository<Notification>, 'findOne'>,
  send?: (mail: NotificationMail) => Promise<unknown>,
) {
  const logger = new Logger('OrderNotificationWorker');
  return async (job: Job<NotificationEmailJob>) => {
    const jobId = validNotificationJobId(job);
    if (!jobId) throw new UnrecoverableError('Invalid order notification job');

    const data = job.data;
    let customer: User | undefined;
    let subject: string;
    let text: string;
    try {
      if ('notificationId' in data) {
        const notification = await notifications.findOne({
          where: { id: data.notificationId },
          relations: { recipient: true },
          select: {
            id: true,
            type: true,
            orderStatus: true,
            title: true,
            message: true,
            recipient: { id: true, role: true, isVerified: true, email: true },
          },
        });
        if (!notification || !workflowEmailEligible(notification))
          return 'skipped-ineligible';
        customer = notification.recipient;
        subject = notification.title;
        text = notification.message;
      } else {
        if (
          !workflowEmailEligible({
            type: 'ORDER_STATUS_CHANGED',
            orderStatus: data.to,
          })
        )
          return 'skipped-ineligible';
        const order = await orders.findOne({
          where: { id: data.orderId },
          relations: { customer: true },
          select: {
            id: true,
            status: true,
            customer: { id: true, role: true, isVerified: true, email: true },
          },
        });
        if (order?.status !== data.to) return 'skipped-order-status';
        customer = order.customer;
        subject = 'Print It order status update';
        text = `Your order ${order.id} moved from ${data.from} to ${data.to}.`;
      }
    } catch {
      throw new Error('Order notification lookup failed');
    }

    if (
      customer?.role !== UserRole.CUSTOMER ||
      !customer.isVerified ||
      !isEmail(customer.email)
    ) {
      return 'skipped-recipient';
    }
    if (!send) {
      logger.log(`Dry run for ${jobId}; email delivery skipped`);
      return 'dry-run';
    }
    try {
      await send({ to: customer.email, subject, text });
    } catch {
      throw new Error('Order notification SMTP delivery failed');
    }
    return 'sent';
  };
}
