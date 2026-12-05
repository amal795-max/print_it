import { ConflictException } from '@nestjs/common';
import type { AdminAdvanceOrderStatus } from './dto/admin-advance-order.dto.js';
import type { OrderStatus } from './order.entity.js';

/**
 * Explicit admin fulfillment state machine.
 * PENDING_PAYMENT / CANCELLED are intentionally absent — customer-only cancel.
 */
const ADMIN_TRANSITIONS: Readonly<
  Partial<Record<OrderStatus, readonly AdminAdvanceOrderStatus[]>>
> = {
  CONFIRMED: ['IN_PROGRESS', 'READY_FOR_DELIVERY'],
  IN_PROGRESS: ['READY_FOR_DELIVERY'],
  READY_FOR_DELIVERY: ['SHIPPED'],
  SHIPPED: ['DELIVERED'],
};

/** Skip of IN_PROGRESS is only valid when every line is ready stock. */
const STOCK_SKIP_TRANSITION = {
  from: 'CONFIRMED',
  to: 'READY_FOR_DELIVERY',
} as const satisfies {
  from: OrderStatus;
  to: AdminAdvanceOrderStatus;
};

export function assertAdminOrderTransition(
  current: OrderStatus,
  next: AdminAdvanceOrderStatus,
  allItemsInStock: boolean,
): void {
  if (!isAdminOrderTransition(current, next, allItemsInStock)) {
    throw new ConflictException({
      code: 'INVALID_STATE',
      message: `Order cannot move from ${current} to ${next}`,
    });
  }
}

export function isAdminOrderTransition(
  current: unknown,
  next: unknown,
  allItemsInStock: boolean,
): boolean {
  if (
    typeof current !== 'string' ||
    !Object.hasOwn(ADMIN_TRANSITIONS, current)
  ) {
    return false;
  }
  const candidates = ADMIN_TRANSITIONS[current as OrderStatus];
  return Boolean(
    candidates?.includes(next as AdminAdvanceOrderStatus) &&
    (allItemsInStock ||
      current !== STOCK_SKIP_TRANSITION.from ||
      next !== STOCK_SKIP_TRANSITION.to),
  );
}
