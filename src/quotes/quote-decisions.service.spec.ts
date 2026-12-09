import { ConfigService } from '@nestjs/config';
import { NotificationWriter } from '../notifications/notification-writer.js';
import { randomUUID } from 'node:crypto';
import {
  QueryFailedError,
  type DataSource,
  type EntityManager,
  type Repository,
} from 'typeorm';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import type { ShippingAddressDto } from '../orders/dto/shipping-address.dto.js';
import type { OrdersService } from '../orders/orders.service.js';
import { Quote } from './quote.entity.js';
import { QuotesService } from './quotes.service.js';

const address: ShippingAddressDto = {
  recipientName: 'Ahmad Mohammad',
  phone: '0912345678',
  city: 'Damascus',
  details: 'Al Mazzeh, building 12, floor 2',
};

function setup() {
  const customerId = randomUUID();
  const request = Object.assign(new CustomRequest(), {
    id: randomUUID(),
    customerId,
    title: 'Replacement gear',
    status: 'QUOTED',
  });
  const quote = Object.assign(new Quote(), {
    id: randomUUID(),
    requestId: request.id,
    adminId: randomUUID(),
    quantity: 2,
    material: 'PETG',
    unitPrice: '150.00',
    total: '300.00',
    estimatedCost: '170.00',
    currency: 'SYP',
    estimatedDays: 5,
    notes: null,
    status: 'SENT',
    createdAt: new Date('2026-12-01T10:00:00.000Z'),
    expiresAt: new Date('2026-12-08T10:00:00.000Z'),
  });
  const manager = {
    query: vi.fn().mockResolvedValue([]),
    findOne: vi.fn(async (entity: unknown, options: { where: object }) => {
      if (entity === Quote) {
        return (options.where as { id: string }).id === quote.id ? quote : null;
      }
      if (entity === CustomRequest) {
        const where = options.where as { id: string; customerId: string };
        return where.id === request.id && where.customerId === customerId
          ? request
          : null;
      }
      return null;
    }),
    update: vi.fn(async (_entity: unknown, _id: string, values: object) => {
      Object.assign(quote, values);
      return { affected: 1 };
    }),
  };
  const transaction = vi.fn(
    async (
      _isolation: string,
      work: (entityManager: EntityManager) => Promise<unknown>,
    ) => work(manager as unknown as EntityManager),
  );
  const order = { id: randomUUID(), status: 'PENDING_PAYMENT' };
  const orders = {
    findByQuote: vi.fn().mockResolvedValue(null),
    createCustom: vi.fn().mockResolvedValue(order),
  };
  const service = new QuotesService(
    {} as Repository<Quote>,
    { transaction } as unknown as DataSource,
    orders as unknown as OrdersService,
    new NotificationWriter(
      new ConfigService({ ORDER_NOTIFICATIONS_ENABLED: 'false' }),
    ),
  );
  return {
    customerId,
    request,
    quote,
    manager,
    transaction,
    order,
    orders,
    service,
  };
}

describe('quote decisions', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(
      new Date('2026-12-01T12:00:00.000Z').getTime(),
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('locks, rechecks ownership, accepts, and creates the order in one transaction', async () => {
    const { customerId, quote, request, manager, orders, order, service } =
      setup();
    await expect(
      service.decide(quote.id, customerId, {
        status: 'ACCEPTED',
        shippingAddress: address,
        expectedShippingFee: '300.00',
      }),
    ).resolves.toEqual({
      quote: expect.objectContaining({ id: quote.id, status: 'ACCEPTED' }),
      order,
    });

    expect(manager.findOne).toHaveBeenNthCalledWith(1, Quote, {
      where: { id: quote.id },
      lock: { mode: 'pessimistic_write' },
    });
    expect(manager.findOne).toHaveBeenNthCalledWith(2, CustomRequest, {
      where: { id: request.id, customerId },
    });
    expect(orders.findByQuote).toHaveBeenCalledWith(manager, quote.id);
    expect(manager.update).toHaveBeenCalledExactlyOnceWith(Quote, quote.id, {
      status: 'ACCEPTED',
    });
    expect(orders.createCustom).toHaveBeenCalledExactlyOnceWith(
      manager,
      quote,
      request,
      address,
      '300.00',
    );
  });

  it('declines without creating or searching for an order', async () => {
    const { customerId, quote, manager, orders, service } = setup();
    const result = await service.decide(quote.id, customerId, {
      status: 'DECLINED',
    });
    expect(result).toEqual({
      quote: expect.objectContaining({ id: quote.id, status: 'DECLINED' }),
      order: null,
    });
    expect(manager.update).toHaveBeenCalledWith(Quote, quote.id, {
      status: 'DECLINED',
    });
    expect(orders.findByQuote).not.toHaveBeenCalled();
    expect(orders.createCustom).not.toHaveBeenCalled();
  });

  it('returns not found without revealing a quote owned by another customer', async () => {
    const { quote, manager, orders, service } = setup();
    await expect(
      service.decide(randomUUID(), randomUUID(), { status: 'DECLINED' }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      service.decide(quote.id, randomUUID(), { status: 'DECLINED' }),
    ).rejects.toMatchObject({ status: 404 });
    expect(manager.update).not.toHaveBeenCalled();
    expect(orders.createCustom).not.toHaveBeenCalled();
  });

  it('rejects expiration exactly at the cutoff without writing', async () => {
    const { customerId, quote, manager, orders, service } = setup();
    vi.mocked(Date.now).mockReturnValue(quote.expiresAt.getTime() - 1);
    await expect(
      service.decide(quote.id, customerId, { status: 'DECLINED' }),
    ).resolves.toMatchObject({ quote: { status: 'DECLINED' } });

    quote.status = 'SENT';
    manager.update.mockClear();
    vi.mocked(Date.now).mockReturnValue(quote.expiresAt.getTime());
    await expect(
      service.decide(quote.id, customerId, {
        status: 'ACCEPTED',
        shippingAddress: address,
        expectedShippingFee: '300.00',
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(manager.update).not.toHaveBeenCalled();
    expect(orders.createCustom).not.toHaveBeenCalled();
  });

  it('makes repeated acceptance idempotent and rejects every conflicting transition', async () => {
    const { customerId, quote, order, orders, service } = setup();
    quote.status = 'ACCEPTED';
    orders.findByQuote.mockResolvedValue(order);
    await expect(
      service.decide(quote.id, customerId, {
        status: 'ACCEPTED',
        shippingAddress: address,
        expectedShippingFee: '300.00',
      }),
    ).resolves.toEqual({
      quote: expect.objectContaining({ status: 'ACCEPTED' }),
      order,
    });
    expect(orders.createCustom).not.toHaveBeenCalled();

    for (const [stored, requested] of [
      ['ACCEPTED', 'DECLINED'],
      ['DECLINED', 'DECLINED'],
      ['DECLINED', 'ACCEPTED'],
      ['EXPIRED', 'DECLINED'],
    ] as const) {
      quote.status = stored;
      await expect(
        service.decide(
          quote.id,
          customerId,
          requested === 'ACCEPTED'
            ? {
                status: requested,
                shippingAddress: address,
                expectedShippingFee: '300.00',
              }
            : { status: requested },
        ),
      ).rejects.toMatchObject({ status: 409 });
    }
  });

  it('propagates order creation failure so the database transaction can roll back', async () => {
    const { customerId, quote, manager, orders, service } = setup();
    const failure = new Error('order item insert failed');
    orders.createCustom.mockRejectedValue(failure);
    await expect(
      service.decide(quote.id, customerId, {
        status: 'ACCEPTED',
        shippingAddress: address,
        expectedShippingFee: '300.00',
      }),
    ).rejects.toBe(failure);
    expect(manager.update).toHaveBeenCalledWith(Quote, quote.id, {
      status: 'ACCEPTED',
    });
  });

  it('recovers the same accepted order after the quote uniqueness safeguard wins a race', async () => {
    const { customerId, quote, order, orders, transaction, service } = setup();
    const unique = new QueryFailedError(
      'insert',
      [],
      Object.assign(new Error('duplicate quote order item'), {
        code: '23505',
        constraint: 'REL_a8f5a693afa8e527e2bd700c64',
      }),
    );
    transaction.mockRejectedValueOnce(unique);
    quote.status = 'ACCEPTED';
    orders.findByQuote.mockResolvedValue(order);

    await expect(
      service.decide(quote.id, customerId, {
        status: 'ACCEPTED',
        shippingAddress: address,
        expectedShippingFee: '300.00',
      }),
    ).resolves.toEqual({
      quote: expect.objectContaining({ status: 'ACCEPTED' }),
      order,
    });
    expect(transaction).toHaveBeenCalledTimes(2);
  });

  it.each(['40001', '40P01'])(
    'maps PostgreSQL transaction conflict %s to a retryable 409',
    async (code) => {
      const { customerId, quote, transaction, service } = setup();
      transaction.mockRejectedValueOnce(
        new QueryFailedError(
          'update',
          [],
          Object.assign(new Error('transaction conflict'), { code }),
        ),
      );
      await expect(
        service.decide(quote.id, customerId, { status: 'DECLINED' }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'DECISION_CONFLICT' },
      });
    },
  );
});
