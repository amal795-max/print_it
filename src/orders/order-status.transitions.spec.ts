import { describe, expect, it } from 'vitest';
import { assertAdminOrderTransition } from './order-status.transitions.js';

describe('assertAdminOrderTransition', () => {
  it('allows the linear admin path', () => {
    expect(() =>
      assertAdminOrderTransition('CONFIRMED', 'IN_PROGRESS', false),
    ).not.toThrow();
    expect(() =>
      assertAdminOrderTransition('IN_PROGRESS', 'READY_FOR_DELIVERY', false),
    ).not.toThrow();
    expect(() =>
      assertAdminOrderTransition('READY_FOR_DELIVERY', 'SHIPPED', true),
    ).not.toThrow();
    expect(() =>
      assertAdminOrderTransition('SHIPPED', 'DELIVERED', true),
    ).not.toThrow();
  });

  it('allows CONFIRMED→READY_FOR_DELIVERY only when all items are IN_STOCK', () => {
    expect(() =>
      assertAdminOrderTransition('CONFIRMED', 'READY_FOR_DELIVERY', true),
    ).not.toThrow();
    expect(() =>
      assertAdminOrderTransition('CONFIRMED', 'READY_FOR_DELIVERY', false),
    ).toThrow(
      expect.objectContaining({
        status: 409,
        response: expect.objectContaining({ code: 'INVALID_STATE' }),
      }),
    );
  });

  it('rejects customer-only and skipped states', () => {
    expect(() =>
      assertAdminOrderTransition('PENDING_PAYMENT', 'IN_PROGRESS', true),
    ).toThrow(
      expect.objectContaining({
        status: 409,
      }),
    );
    expect(() =>
      assertAdminOrderTransition('CONFIRMED', 'SHIPPED', true),
    ).toThrow(
      expect.objectContaining({
        status: 409,
      }),
    );
  });
});
