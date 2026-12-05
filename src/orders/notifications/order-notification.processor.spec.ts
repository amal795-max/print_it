import { Logger } from '@nestjs/common';
import { UnrecoverableError, type Job } from 'bullmq';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserRole } from '../../authentication/roles/user-role.enum.js';
import type { Order } from '../order.entity.js';
import {
  orderNotificationJob,
  orderNotificationJobId,
  type OrderStatusTransition,
} from './order-notification.job.js';
import { createOrderNotificationProcessor } from './order-notification.processor.js';

const transition = {
  orderId: '7cb813eb-5652-4b38-a23f-6c70fdab7a78',
  from: 'READY_FOR_DELIVERY',
  to: 'SHIPPED',
} as const;
const jobFixture = {
  id: orderNotificationJobId(transition),
  data: transition,
  name: orderNotificationJob,
};
const job = jobFixture as Job<OrderStatusTransition>;
const customer = {
  email: 'customer@example.test',
  role: UserRole.CUSTOMER,
  isVerified: true,
};
const order = { id: transition.orderId, status: 'SHIPPED', customer };

afterEach(() => vi.restoreAllMocks());

describe('order notification worker processor', () => {
  it('rejects an invalid ID, unsupported transition or mismatched job name without querying', async () => {
    const findOne = vi.fn();
    const processJob = createOrderNotificationProcessor({ findOne });
    const invalidJobs = [
      { ...jobFixture, id: 'unexpected' },
      { ...jobFixture, name: 'otp' },
      { ...jobFixture, data: { ...transition, orderId: 'invalid' } },
      { ...jobFixture, data: { ...transition, from: 'CONFIRMED' } },
    ] as Job<OrderStatusTransition>[];
    for (const invalidJob of invalidJobs) {
      await expect(processJob(invalidJob)).rejects.toBeInstanceOf(
        UnrecoverableError,
      );
    }
    expect(findOne).not.toHaveBeenCalled();
  });

  it('loads only required current data and logs a dry run without the email address', async () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    const findOne = vi.fn().mockResolvedValue(order);
    await expect(
      createOrderNotificationProcessor({ findOne })(job),
    ).resolves.toBe('dry-run');
    expect(findOne).toHaveBeenCalledExactlyOnceWith({
      where: { id: order.id },
      relations: { customer: true },
      select: {
        id: true,
        status: true,
        customer: { id: true, role: true, isVerified: true, email: true },
      },
    });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      `Dry run for ${job.id}; email delivery skipped`,
    );
  });

  it.each([
    [null, 'skipped-order-status'],
    [{ ...order, status: 'DELIVERED' }, 'skipped-order-status'],
    [{ ...order, customer: null }, 'skipped-recipient'],
    [
      { ...order, customer: { ...customer, role: UserRole.ADMIN } },
      'skipped-recipient',
    ],
    [
      { ...order, customer: { ...customer, isVerified: false } },
      'skipped-recipient',
    ],
    [
      { ...order, customer: { ...customer, email: 'invalid-address' } },
      'skipped-recipient',
    ],
  ])('skips %j with %s', async (current, result) => {
    const findOne = vi.fn().mockResolvedValue(current);
    const send = vi.fn();
    await expect(
      createOrderNotificationProcessor({ findOne }, send)(job),
    ).resolves.toBe(result);
    expect(send).not.toHaveBeenCalled();
  });

  it('makes lookup and SMTP errors retryable with sanitized reasons and reloads the recipient on retry', async () => {
    const email = 'updated@example.test';
    const findOne = vi
      .fn<() => Promise<Order | null>>()
      .mockRejectedValueOnce(new Error('private connection details'))
      .mockResolvedValueOnce(order as Order)
      .mockResolvedValueOnce({
        ...order,
        customer: { ...customer, email },
      } as Order);
    const send = vi
      .fn()
      .mockRejectedValueOnce(new Error('private SMTP details'))
      .mockResolvedValueOnce(undefined);
    const processJob = createOrderNotificationProcessor({ findOne }, send);

    for (const message of [
      'Order notification lookup failed',
      'Order notification SMTP delivery failed',
    ]) {
      try {
        await processJob(job);
        expect.unreachable('expected a retryable error');
      } catch (error) {
        expect(error).toEqual(new Error(message));
        expect(error).not.toBeInstanceOf(UnrecoverableError);
      }
    }
    await expect(processJob(job)).resolves.toBe('sent');
    expect(send).toHaveBeenLastCalledWith({
      to: email,
      subject: 'Print It order status update',
      text: `Your order ${order.id} moved from READY_FOR_DELIVERY to SHIPPED.`,
    });
  });
});
