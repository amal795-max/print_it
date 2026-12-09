import type { JobsOptions } from 'bullmq';
import type { AdminAdvanceOrderStatus } from '../dto/admin-advance-order.dto.js';
import type { OrderStatus } from '../order.entity.js';

export const orderNotificationQueue = 'print-it-order-notifications';
export const orderNotificationJob = 'order-status-changed';

export interface OrderStatusTransition {
  orderId: string;
  from: OrderStatus;
  to: AdminAdvanceOrderStatus;
}

// The admin fulfillment graph is acyclic, so each edge can occur once per order.
export function orderNotificationJobId({
  orderId,
  from,
  to,
}: OrderStatusTransition) {
  return `${orderId}--${from}--${to}`;
}

export const orderNotificationJobOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 1_000 },
  removeOnComplete: { age: 86_400, count: 1_000 },
  removeOnFail: { age: 86_400, count: 1_000 },
} satisfies JobsOptions;

export const workflowNotificationJob = 'workflow-notification-email';

export interface WorkflowNotificationJob {
  notificationId: string;
}

export type NotificationEmailJob =
  OrderStatusTransition | WorkflowNotificationJob;

export function workflowNotificationJobId(notificationId: string) {
  return `notification-${notificationId}`;
}
