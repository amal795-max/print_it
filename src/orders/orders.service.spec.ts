import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import { Quote } from '../quotes/quote.entity.js';
import { OrderItem } from './order-item.entity.js';
import { Order } from './order.entity.js';
import { OrdersService } from './orders.service.js';

const address = {
  recipientName: 'Ahmad Mohammad',
  phone: '0912345678',
  city: 'Damascus',
  details: 'Al Mazzeh, building 12, floor 2',
  latitude: 33.503,
  longitude: 36.25,
};

function setup(shippingFee?: string) {
  const saved: unknown[] = [];
  const manager = {
    create: vi.fn((_entity: unknown, values: object) => values),
    save: vi.fn(async (entity: unknown, values: object) => {
      const result = { ...values, id: randomUUID() };
      saved.push(result);
      return result;
    }),
    findOne: vi.fn(),
  };
  const config = {
    get: (key: string) =>
      key === 'SHIPPING_FEE_SYP' ? shippingFee : undefined,
  } as ConfigService;
  return {
    manager,
    saved,
    service: new OrdersService(config),
  };
}

function fixtures() {
  return {
    quote: Object.assign(new Quote(), {
      id: randomUUID(),
      requestId: randomUUID(),
      adminId: randomUUID(),
      quantity: 3,
      material: 'PETG',
      unitPrice: '0.29',
      total: '0.87',
      estimatedCost: '0.41',
      currency: 'SYP',
      estimatedDays: 5,
    }),
    request: Object.assign(new CustomRequest(), {
      id: randomUUID(),
      customerId: randomUUID(),
      title: 'Replacement gear',
      preferredMaterial: 'PLA',
      preferredColor: 'White',
    }),
  };
}

describe('OrdersService', () => {
  it('creates exact custom order and item snapshots without using preferences', async () => {
    const { manager, service } = setup('20.13');
    const { quote, request } = fixtures();
    const response = await service.createCustom(
      manager as unknown as EntityManager,
      quote,
      request,
      address,
      '20.13',
    );

    expect(manager.create).toHaveBeenNthCalledWith(
      1,
      Order,
      expect.objectContaining({
        customerId: request.customerId,
        source: 'CUSTOM',
        status: 'PENDING_PAYMENT',
        shippingAddress: address,
        subtotal: '0.87',
        shippingFee: '20.13',
        total: '21.00',
        currency: 'SYP',
        idempotencyKey: `quote:${quote.id}`,
      }),
    );
    expect(manager.create).toHaveBeenNthCalledWith(
      2,
      OrderItem,
      expect.objectContaining({
        quoteId: quote.id,
        productVariantId: null,
        titleSnapshot: request.title,
        materialSnapshot: 'PETG',
        colorSnapshot: null,
        quantity: 3,
        unitPrice: '0.29',
        lineTotal: '0.87',
        estimatedCost: '0.41',
        fulfillmentMode: 'MADE_TO_ORDER',
        estimatedProductionDays: 5,
      }),
    );
    expect(response).toMatchObject({
      customerId: request.customerId,
      source: 'CUSTOM',
      status: 'PENDING_PAYMENT',
      subtotal: '0.87',
      shippingFee: '20.13',
      total: '21.00',
      currency: 'SYP',
      items: [
        expect.objectContaining({
          sourceType: 'CUSTOM',
          material: 'PETG',
          color: null,
          reviewed: false,
        }),
      ],
    });
    expect(response).not.toHaveProperty('paymentAttempts');
  });

  it.each([undefined, '20', '20.0', '-1.00', '10000000000.00'])(
    'rejects missing or invalid shipping configuration %s before writing',
    async (shippingFee) => {
      const { manager, service } = setup(shippingFee);
      const { quote, request } = fixtures();
      await expect(
        service.createCustom(
          manager as unknown as EntityManager,
          quote,
          request,
          address,
          '20.13',
        ),
      ).rejects.toMatchObject({ status: 500 });
      expect(manager.save).not.toHaveBeenCalled();
    },
  );

  it('rejects a configured fee that would overflow NUMERIC(12,2)', async () => {
    const { manager, service } = setup('0.01');
    const { quote, request } = fixtures();
    quote.total = '9999999999.99';
    await expect(
      service.createCustom(
        manager as unknown as EntityManager,
        quote,
        request,
        address,
        '0.01',
      ),
    ).rejects.toMatchObject({ status: 500 });
    expect(manager.save).not.toHaveBeenCalled();
  });
});
