import type { Notification } from './notification.entity.js';

export function workflowEmailEligible({
  type,
  orderStatus,
}: Pick<Notification, 'type' | 'orderStatus'>): boolean {
  return (
    type === 'REQUEST_NEEDS_INFO' ||
    type === 'REQUEST_REJECTED' ||
    type === 'QUOTE_ISSUED' ||
    (type === 'ORDER_STATUS_CHANGED' && orderStatus === 'SHIPPED')
  );
}
