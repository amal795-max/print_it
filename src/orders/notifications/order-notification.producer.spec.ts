import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { orderNotificationConfig } from './order-notification.config.js';
import { workflowNotificationJobId } from './order-notification.job.js';
import { OrderNotificationProducer } from './order-notification.producer.js';

const { add, close, disconnect } = vi.hoisted(() => ({
  add: vi.fn(),
  close: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock('bullmq', () => ({
  Queue: vi.fn(
    class {
      add = add;
      close = close;
      on = vi.fn();
    },
  ),
}));
vi.mock('ioredis', () => ({
  Redis: vi.fn(
    class {
      disconnect = disconnect;
    },
  ),
}));

const enabled = {
  NODE_ENV: 'development',
  DB_HOST: '127.0.0.1',
  RENDER: '',
  ORDER_NOTIFICATIONS_ENABLED: 'true',
  ORDER_NOTIFICATIONS_REDIS_HOST: '127.0.0.1',
  ORDER_NOTIFICATIONS_REDIS_PORT: '56379',
  ORDER_NOTIFICATIONS_SMTP_SEND: 'false',
};

const transition = {
  id: '7cb813eb-5652-4b38-a23f-6c70fdab7a78',
  type: 'ORDER_STATUS_CHANGED',
  orderStatus: 'SHIPPED',
} as const;

function configuration(overrides: Record<string, string> = {}) {
  return new ConfigService({ ...enabled, ...overrides });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  add.mockReset();
  close.mockResolvedValue(undefined);
});

describe('OrderNotificationProducer', () => {
  it.each([
    { ORDER_NOTIFICATIONS_ENABLED: '' },
    { NODE_ENV: '' },
    { NODE_ENV: 'production' },
    { RENDER: 'true' },
    { DB_HOST: 'postgres.example.test' },
    { ORDER_NOTIFICATIONS_REDIS_HOST: 'redis.example.test' },
    { ORDER_NOTIFICATIONS_REDIS_HOST: 'localhost' },
    { ORDER_NOTIFICATIONS_REDIS_PORT: '' },
    { ORDER_NOTIFICATIONS_REDIS_PORT: '65536' },
  ] as Record<string, string>[])(
    'opens no connection with %o',
    async (overrides) => {
      await expect(
        new OrderNotificationProducer(configuration(overrides)).enqueue(
          transition,
        ),
      ).rejects.toThrow('queue is disabled');
      expect(Redis).not.toHaveBeenCalled();
      expect(Queue).not.toHaveBeenCalled();
    },
  );

  it('uses dry-run by default and never enables SMTP in test', () => {
    expect(orderNotificationConfig(configuration())).toMatchObject({
      enabled: true,
      sendEmail: false,
    });
    expect(
      orderNotificationConfig(
        configuration({ ORDER_NOTIFICATIONS_SMTP_SEND: 'true' }),
      ),
    ).toMatchObject({ enabled: true, sendEmail: true });
    expect(
      orderNotificationConfig(
        configuration({
          NODE_ENV: 'test',
          ORDER_NOTIFICATIONS_SMTP_SEND: 'true',
        }),
      ),
    ).toMatchObject({ enabled: true, sendEmail: false });
  });

  it('enqueues minimal transition data, a deterministic ID and bounded exponential retries', async () => {
    add.mockResolvedValue(undefined);
    const producer = new OrderNotificationProducer(configuration());
    await producer.enqueue(transition);
    await producer.enqueue({ ...transition });

    const jobId = workflowNotificationJobId(transition.id);
    expect(add).toHaveBeenCalledTimes(2);
    for (const args of add.mock.calls) {
      expect(args).toEqual([
        'workflow-notification-email',
        { notificationId: transition.id },
        expect.objectContaining({
          jobId,
          attempts: 3,
          backoff: { type: 'exponential', delay: 1_000 },
          removeOnComplete: { age: 86_400, count: 1_000 },
          removeOnFail: { age: 86_400, count: 1_000 },
        }),
      ]);
    }
    expect(disconnect).toHaveBeenCalledTimes(2);
  });

  it('propagates Redis failures to the outbox relay', async () => {
    add.mockRejectedValue(new Error('Redis unavailable'));
    await expect(
      new OrderNotificationProducer(configuration()).enqueue(transition),
    ).rejects.toThrow('Redis unavailable');
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('skips ineligible events before connecting', async () => {
    await new OrderNotificationProducer(configuration()).enqueue({
      ...transition,
      orderStatus: 'DELIVERED',
    });
    expect(Redis).not.toHaveBeenCalled();
  });

  it('rejects at the deadline and disconnects even if Redis never responds', async () => {
    vi.useFakeTimers();
    add.mockImplementation(() => new Promise(() => {}));
    const pending = expect(
      new OrderNotificationProducer(configuration()).enqueue(transition),
    ).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(999);
    expect(disconnect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
