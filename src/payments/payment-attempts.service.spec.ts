import { NotificationWriter } from '../notifications/notification-writer.js';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { ProductVariant } from '../product-variants/product-variant.entity.js';
import { OrderItem } from '../orders/order-item.entity.js';
import { Order } from '../orders/order.entity.js';
import { PaymentAttempt } from './payment-attempt.entity.js';
import { PaymentAttemptsService } from './payment-attempts.service.js';

function fixture() {
  const customerId = randomUUID();
  const order: Order = Object.assign(new Order(), {
    id: randomUUID(),
    customerId,
    source: 'CUSTOM',
    status: 'PENDING_PAYMENT',
    shippingAddress: {
      recipientName: 'Customer',
      phone: '0912345678',
      city: 'Damascus',
      details: 'Building 12',
    },
    subtotal: '100.00',
    shippingFee: '20.00',
    total: '120.00',
    currency: 'SYP',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  });
  const item: OrderItem = Object.assign(new OrderItem(), {
    id: randomUUID(),
    orderId: order.id,
    productVariantId: null,
    quoteId: randomUUID(),
    titleSnapshot: 'Custom gear',
    materialSnapshot: 'PETG',
    colorSnapshot: null,
    quantity: 1,
    unitPrice: '100.00',
    lineTotal: '100.00',
    fulfillmentMode: 'MADE_TO_ORDER',
    estimatedProductionDays: 3,
    review: null,
  });
  return { customerId, order, item };
}

function setup(options?: {
  enabled?: string;
  nodeEnv?: string;
  fixture?: ReturnType<typeof fixture>;
}) {
  const data = options?.fixture ?? fixture();
  const attempts: PaymentAttempt[] = [];
  const variants: ProductVariant[] = [];
  let items = [data.item];
  let transactionTail = Promise.resolve<unknown>(undefined);
  let failPaymentSave = false;

  const manager = {
    query: vi.fn().mockResolvedValue([]),
    findOne: vi.fn(
      async (entity: unknown, query: { where: Record<string, string> }) =>
        entity === Order &&
        query.where.id === data.order.id &&
        query.where.customerId === data.customerId
          ? data.order
          : null,
    ),
    find: vi.fn(async (entity: unknown) =>
      entity === OrderItem ? items : entity === ProductVariant ? variants : [],
    ),
    findOneBy: vi.fn(
      async (
        _entity: unknown,
        where: { orderId: string; idempotencyKey: string },
      ) =>
        attempts.find(
          (attempt) =>
            attempt.orderId === where.orderId &&
            attempt.idempotencyKey === where.idempotencyKey,
        ) ?? null,
    ),
    create: vi.fn((entity: new () => object, values: object) =>
      Object.assign(new entity(), values),
    ),
    save: vi.fn(async (entity: unknown, value: PaymentAttempt) => {
      if (entity === PaymentAttempt && failPaymentSave) {
        throw new Error('simulated attempt insert failure');
      }
      value.id = randomUUID();
      attempts.push(value);
      return value;
    }),
    update: vi.fn(async (entity: unknown, id: string, changes: object) => {
      if (entity === Order && id === data.order.id)
        Object.assign(data.order, changes);
      if (entity === ProductVariant) {
        const variant = variants.find((candidate) => candidate.id === id);
        if (variant) Object.assign(variant, changes);
      }
      return { affected: 1 };
    }),
  };
  const transaction = vi.fn(
    (
      _isolation: string,
      work: (manager: EntityManager) => Promise<unknown>,
    ) => {
      const run = transactionTail.then(async () => {
        const orderStatus = data.order.status;
        const orderUpdatedAt = data.order.updatedAt;
        const attemptCount = attempts.length;
        const stock = variants.map((variant) => variant.stockQuantity);
        try {
          return await work(manager as unknown as EntityManager);
        } catch (error) {
          data.order.status = orderStatus;
          data.order.updatedAt = orderUpdatedAt;
          attempts.splice(attemptCount);
          variants.forEach((variant, index) => {
            variant.stockQuantity = stock[index];
          });
          throw error;
        }
      });
      transactionTail = run.catch(() => undefined);
      return run;
    },
  );
  const dataSource = { transaction } as unknown as DataSource;
  const orderRepository = {
    existsBy: vi.fn(
      async ({ id, customerId }) =>
        id === data.order.id && customerId === data.customerId,
    ),
  } as unknown as Repository<Order>;
  const attemptRepository = {
    find: vi.fn(async () => attempts),
  } as unknown as Repository<PaymentAttempt>;
  const config = new ConfigService({
    MOCK_PAYMENTS_ENABLED: options?.enabled ?? 'true',
    NODE_ENV: options?.nodeEnv ?? 'test',
  });
  return {
    ...data,
    attempts,
    variants,
    manager,
    dataSource,
    transaction,
    service: new PaymentAttemptsService(
      config,
      dataSource,
      orderRepository,
      attemptRepository,
      new NotificationWriter(
        new ConfigService({ ORDER_NOTIFICATIONS_ENABLED: 'false' }),
      ),
    ),
    setItems(value: OrderItem[]) {
      items = value;
    },
    failPaymentSave() {
      failPaymentSave = true;
    },
  };
}

describe('PaymentAttemptsService', () => {
  it('creates an exact successful attempt and confirms the locked order', async () => {
    const context = setup();
    const result = await context.service.create(
      context.customerId,
      context.order.id,
      'k'.repeat(128),
      { testScenario: 'SUCCESS' },
    );

    expect(result).toMatchObject({
      replayed: false,
      body: {
        attempt: {
          status: 'SUCCEEDED',
          amount: '120.00',
          currency: 'SYP',
          failureReason: null,
        },
        order: { status: 'CONFIRMED', total: '120.00' },
      },
    });
    expect(context.manager.findOne).toHaveBeenCalledWith(
      Order,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
    expect(context.attempts).toHaveLength(1);
    expect(context.attempts[0].idempotencyKey).toMatch(/^[a-f0-9]{64}$/);
    expect(context.order.status).toBe('CONFIRMED');
    expect(context.manager.find).not.toHaveBeenCalledWith(
      ProductVariant,
      expect.anything(),
    );
  });

  it('never locks or deducts catalog stock for a CUSTOM order with a mismatched catalog line', async () => {
    const context = setup();
    const variant = Object.assign(new ProductVariant(), {
      id: randomUUID(),
      fulfillmentMode: 'IN_STOCK',
      stockQuantity: 5,
    });
    context.variants.push(variant);
    context.item.productVariantId = variant.id;
    context.item.quoteId = null;
    context.item.fulfillmentMode = 'IN_STOCK';

    await expect(
      context.service.create(
        context.customerId,
        context.order.id,
        'custom-key',
        {
          testScenario: 'SUCCESS',
        },
      ),
    ).resolves.toMatchObject({
      body: {
        attempt: { status: 'SUCCEEDED' },
        order: { status: 'CONFIRMED' },
      },
    });
    expect(context.manager.find).not.toHaveBeenCalledWith(
      ProductVariant,
      expect.anything(),
    );
    expect(variant.stockQuantity).toBe(5);
  });

  it('records a simulated failure without changing the order state', async () => {
    const context = setup();
    const result = await context.service.create(
      context.customerId,
      context.order.id,
      'failure-key',
      { testScenario: 'FAILURE' },
    );
    expect(result.body.attempt).toMatchObject({
      status: 'FAILED',
      amount: '120.00',
      currency: 'SYP',
      failureReason: 'SIMULATED_FAILURE',
    });
    expect(result.body.order.status).toBe('PENDING_PAYMENT');
    expect(context.order.status).toBe('PENDING_PAYMENT');
    expect(context.manager.update).not.toHaveBeenCalledWith(
      Order,
      expect.anything(),
      expect.anything(),
    );
  });

  it('isolates foreign orders and rejects ineligible states', async () => {
    const context = setup();
    await expect(
      context.service.create(randomUUID(), context.order.id, 'missing-key', {
        testScenario: 'SUCCESS',
      }),
    ).rejects.toMatchObject({ status: 404 });

    context.order.status = 'CANCELLED';
    await expect(
      context.service.create(
        context.customerId,
        context.order.id,
        'cancelled-key',
        { testScenario: 'SUCCESS' },
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'INVALID_STATE' }),
    });
    expect(context.attempts).toHaveLength(0);
  });

  it('replays the same key, rejects a changed body, and prevents duplicate success', async () => {
    const context = setup();
    const key = 'one-logical-payment';
    const [first, replay] = await Promise.all([
      context.service.create(context.customerId, context.order.id, key, {
        testScenario: 'SUCCESS',
      }),
      context.service.create(context.customerId, context.order.id, key, {
        testScenario: 'SUCCESS',
      }),
    ]);
    expect(
      [first.replayed, replay.replayed].sort(
        (left, right) => Number(left) - Number(right),
      ),
    ).toEqual([false, true]);
    expect(context.attempts).toHaveLength(1);

    await expect(
      context.service.create(context.customerId, context.order.id, key, {
        testScenario: 'FAILURE',
      }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'IDEMPOTENCY_KEY_REUSED' }),
    });
    await expect(
      context.service.create(
        context.customerId,
        context.order.id,
        'another-success-key',
        { testScenario: 'SUCCESS' },
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(context.attempts).toHaveLength(1);
  });

  it('locks and deducts stock, reports unavailable stock without an attempt, and rolls back partial work', async () => {
    const context = setup();
    context.order.source = 'CATALOG';
    const variant = Object.assign(new ProductVariant(), {
      id: randomUUID(),
      fulfillmentMode: 'IN_STOCK',
      stockQuantity: 2,
    });
    context.variants.push(variant);
    context.item.productVariantId = variant.id;
    context.item.quoteId = null;
    context.item.fulfillmentMode = 'IN_STOCK';
    context.item.quantity = 2;

    context.failPaymentSave();
    await expect(
      context.service.create(
        context.customerId,
        context.order.id,
        'rollback-key',
        { testScenario: 'SUCCESS' },
      ),
    ).rejects.toThrow('simulated attempt insert failure');
    expect(context.manager.find).toHaveBeenCalledWith(
      ProductVariant,
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
    expect(context.manager.update).toHaveBeenCalledWith(
      ProductVariant,
      variant.id,
      expect.objectContaining({ stockQuantity: 0 }),
    );
    expect(variant.stockQuantity).toBe(2);
    expect(context.order.status).toBe('PENDING_PAYMENT');
    expect(context.attempts).toHaveLength(0);

    const unavailable = setup();
    unavailable.order.source = 'CATALOG';
    const emptyVariant = Object.assign(new ProductVariant(), {
      id: randomUUID(),
      fulfillmentMode: 'IN_STOCK',
      stockQuantity: 0,
    });
    unavailable.variants.push(emptyVariant);
    unavailable.item.productVariantId = emptyVariant.id;
    unavailable.item.quoteId = null;
    unavailable.item.fulfillmentMode = 'IN_STOCK';
    await expect(
      unavailable.service.create(
        unavailable.customerId,
        unavailable.order.id,
        'out-stock-key',
        { testScenario: 'SUCCESS' },
      ),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'OUT_OF_STOCK' }),
    });
    expect(unavailable.attempts).toHaveLength(0);
  });

  it.each([
    { enabled: 'false', nodeEnv: 'test' },
    { enabled: 'true', nodeEnv: 'production' },
    { enabled: 'true', nodeEnv: 'staging' },
  ])(
    'keeps mock writes unavailable for unsafe configuration %#',
    async (config) => {
      const context = setup(config);
      await expect(
        context.service.create(
          context.customerId,
          context.order.id,
          'disabled-key',
          { testScenario: 'SUCCESS' },
        ),
      ).rejects.toMatchObject({
        status: 404,
        response: expect.objectContaining({ code: 'MOCK_PAYMENTS_DISABLED' }),
      });
      expect(context.transaction).not.toHaveBeenCalled();
    },
  );

  it('lists only attempts after verifying order ownership', async () => {
    const context = setup();
    await context.service.create(
      context.customerId,
      context.order.id,
      'failed-list-key',
      { testScenario: 'FAILURE' },
    );
    const result = await context.service.list(
      context.customerId,
      context.order.id,
    );
    expect(result.data).toEqual([
      expect.objectContaining({
        status: 'FAILED',
        amount: '120.00',
        currency: 'SYP',
      }),
    ]);
    expect(result.data[0]).not.toHaveProperty('idempotencyKey');
    await expect(
      context.service.list(randomUUID(), context.order.id),
    ).rejects.toMatchObject({ status: 404 });
  });
});
