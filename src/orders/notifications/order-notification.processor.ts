import { Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { isEmail, isUUID } from 'class-validator';
import type { Repository } from 'typeorm';
import { UserRole } from '../../authentication/roles/user-role.enum.js';
import { isAdminOrderTransition } from '../order-status.transitions.js';
import type { Order } from '../order.entity.js';
import {
  orderNotificationJob,
  orderNotificationJobId,
  type OrderStatusTransition,
} from './order-notification.job.js';

type NotificationMail = { to: string; subject: string; text: string };

export function validNotificationJobId(job?: Job<OrderStatusTransition>) {
  const data = job?.data;
  if (
    job?.name === orderNotificationJob &&
    isUUID(data?.orderId) &&
    data &&
    isAdminOrderTransition(data.from, data.to, true) &&
    job.id === orderNotificationJobId(data)
  ) {
    return job.id;
  }
}

export function createOrderNotificationProcessor(
  orders: Pick<Repository<Order>, 'findOne'>,
  send?: (mail: NotificationMail) => Promise<unknown>,
) {
  const logger = new Logger('OrderNotificationWorker');
  return async (job: Job<OrderStatusTransition>) => {
    const jobId = validNotificationJobId(job);
    if (!jobId) throw new UnrecoverableError('Invalid order notification job');

    let order: Order | null;
    try {
      order = await orders.findOne({
        where: { id: job.data.orderId },
        relations: { customer: true },
        select: {
          id: true,
          status: true,
          customer: { id: true, role: true, isVerified: true, email: true },
        },
      });
    } catch {
      throw new Error('Order notification lookup failed');
    }

    if (order?.status !== job.data.to) return 'skipped-order-status';

    const customer = order.customer;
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
      await send({
        to: customer.email,
        subject: 'Print It order status update',
        text: `Your order ${order.id} moved from ${job.data.from} to ${job.data.to}.`,
      });
    } catch {
      throw new Error('Order notification SMTP delivery failed');
    }
    return 'sent';
  };
}
