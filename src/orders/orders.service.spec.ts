import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { In, type EntityManager, type Repository } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import type { ProductVariant } from '../product-variants/product-variant.entity.js';
import { Quote } from '../quotes/quote.entity.js';
import { User } from '../users/user.entity.js';
import { OrderNotificationProducer } from './notifications/order-notification.producer.js';
import { Notification } from '../notifications/notification.entity.js';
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
const contact = {
  fullName: 'Order Customer',
  email: 'order-customer@example.test',
  phone: '+963912345670',
};
const customerSelect = { id: true, fullName: true, email: true, phone: true };

function setup(
  shippingFee?: string,
  repository = {} as Repository<Order>,
  variantRepository = {} as Repository<ProductVariant>,
) {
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
  const notifications = new OrderNotificationProducer(config);
  return {
    manager,
    saved,
    notifications,
    service: new OrdersService(config, repository, variantRepository, notifications),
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
  it('lists only the customer orders with canonical pagination and full snapshots', async () => {
    const customerId = randomUUID();
    const legacyAddress = { city: 'Damascus', legacyLine: 'Preserved value' };
    const order = Object.assign(new Order(), {
      id: randomUUID(),
      customerId,
      source: 'CUSTOM',
      status: 'PENDING_PAYMENT',
      shippingAddress: legacyAddress,
      subtotal: '0.87',
      shippingFee: '20.13',
      total: '21.00',
      currency: 'SYP',
      createdAt: new Date('2026-01-02T03:04:05.000Z'),
      updatedAt: new Date('2026-01-02T03:04:05.000Z'),
      items: [
        Object.assign(new OrderItem(), {
          id: randomUUID(),
          orderId: 'order-id',
          productVariantId: null,
          quoteId: randomUUID(),
          titleSnapshot: 'Replacement gear',
          materialSnapshot: 'PETG',
          colorSnapshot: null,
          quantity: 3,
          unitPrice: '0.29',
          lineTotal: '0.87',
          fulfillmentMode: 'MADE_TO_ORDER',
          estimatedProductionDays: 5,
          review: {},
        }),
      ],
    });
    const findAndCount = vi.fn().mockResolvedValue([[order], 1]);
    const repository = { findAndCount } as unknown as Repository<Order>;
    const { service } = setup('20.13', repository);

    const response = await service.list(customerId, { page: 2, limit: 7 });
    expect(response).toEqual({
      data: [
        expect.objectContaining({
          id: order.id,
          shippingAddress: legacyAddress,
          subtotal: '0.87',
          shippingFee: '20.13',
          total: '21.00',
          items: [expect.objectContaining({ reviewed: true })],
        }),
      ],
      pagination: { page: 2, limit: 7, total: 1 },
    });
    expect(response.data[0]).not.toHaveProperty('customer');
    expect(findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { customerId },
        skip: 7,
        take: 7,
        relations: { items: { review: true } },
      }),
    );
  });

  it('isolates missing and foreign-owned order details as not found', async () => {
    const findOne = vi.fn().mockResolvedValue(null);
    const repository = { findOne } as unknown as Repository<Order>;
    const { service } = setup('20.13', repository);
    const customerId = randomUUID();
    const id = randomUUID();

    await expect(service.get(customerId, id)).rejects.toMatchObject({
      status: 404,
    });
    expect(findOne).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id, customerId } }),
    );
  });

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

  it('creates a catalog order with server-owned prices and shipping fee', async () => {
    const customerId = randomUUID();
    const variantId = randomUUID();
    const productId = randomUUID();
    const variant = {
      id: variantId,
      productId,
      material: 'PETG',
      color: 'Black',
      price: '150.00',
      unitCost: '80.00',
      fulfillmentMode: 'IN_STOCK',
      stockQuantity: 5,
      estimatedProductionDays: null,
      isActive: true,
      product: { id: productId, title: 'Handle', isActive: true },
    } as ProductVariant;
    const findOne = vi.fn().mockResolvedValue(null);
    const find = vi.fn().mockResolvedValue([variant]);
    const txManager = {
      create: vi.fn((_entity: unknown, values: object) => values),
      save: vi.fn(async (_entity: unknown, values: object | object[]) => {
        if (Array.isArray(values)) {
          return values.map((value) => ({ ...value, id: randomUUID() }));
        }
        return { ...values, id: randomUUID() };
      }),
    };
    const repository = {
      findOne,
      manager: {
        transaction: vi.fn(async (work: (manager: unknown) => unknown) =>
          work(txManager),
        ),
      },
    } as unknown as Repository<Order>;
    const { service } = setup('20.00', repository, {
      find,
    } as unknown as Repository<ProductVariant>);

    const result = await service.createCatalog(customerId, 'checkout-key-1', {
      items: [{ variantId, quantity: 2 }],
      shippingAddress: address,
    });

    expect(result.replayed).toBe(false);
    expect(result.order).toMatchObject({
      source: 'CATALOG',
      status: 'PENDING_PAYMENT',
      subtotal: '300.00',
      shippingFee: '20.00',
      total: '320.00',
      items: [
        expect.objectContaining({
          sourceType: 'CATALOG',
          productVariantId: variantId,
          quantity: 2,
          unitPrice: '150.00',
          lineTotal: '300.00',
          title: 'Handle',
        }),
      ],
    });
  });

  it('rejects duplicate variantIds in catalog checkout', async () => {
    const variantId = randomUUID();
    const repository = {
      findOne: vi.fn().mockResolvedValue(null),
    } as unknown as Repository<Order>;
    const { service } = setup('20.00', repository);

    await expect(
      service.createCatalog(randomUUID(), 'checkout-key-2', {
        items: [
          { variantId, quantity: 1 },
          { variantId, quantity: 2 },
        ],
        shippingAddress: address,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('rejects MADE_TO_ORDER variants from catalog checkout', async () => {
    const variantId = randomUUID();
    const productId = randomUUID();
    const findOne = vi.fn().mockResolvedValue(null);
    const find = vi.fn().mockResolvedValue([
      {
        id: variantId,
        productId,
        material: 'PETG',
        color: 'Black',
        price: '150.00',
        unitCost: null,
        fulfillmentMode: 'MADE_TO_ORDER',
        stockQuantity: 0,
        estimatedProductionDays: 5,
        isActive: true,
        product: { id: productId, title: 'Handle', isActive: true },
      },
    ]);
    const repository = {
      findOne,
      manager: { transaction: vi.fn() },
    } as unknown as Repository<Order>;
    const { service } = setup('20.00', repository, {
      find,
    } as unknown as Repository<ProductVariant>);

    await expect(
      service.createCatalog(randomUUID(), 'checkout-key-mto', {
        items: [{ variantId, quantity: 1 }],
        shippingAddress: address,
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(repository.manager.transaction).not.toHaveBeenCalled();
  });

  it('does not create a catalog order when unauthenticated', async () => {
    const repository = {
      findOne: vi.fn(),
      manager: { transaction: vi.fn() },
    } as unknown as Repository<Order>;
    const { service } = setup('20.00', repository);

    await expect(
      service.createCatalog('', 'checkout-key-unauth', {
        items: [{ variantId: randomUUID(), quantity: 1 }],
        shippingAddress: address,
      }),
    ).rejects.toMatchObject({ status: 401 });
    expect(repository.findOne).not.toHaveBeenCalled();
    expect(repository.manager.transaction).not.toHaveBeenCalled();
  });

  it('cancels a pending payment order for the owner', async () => {
    const customerId = randomUUID();
    const order = Object.assign(new Order(), {
      id: randomUUID(),
      customerId,
      source: 'CATALOG',
      status: 'PENDING_PAYMENT',
      shippingAddress: address,
      subtotal: '150.00',
      shippingFee: '20.00',
      total: '170.00',
      currency: 'SYP',
      items: [],
    });
    const txManager = {
      findOne: vi.fn().mockResolvedValue(order),
      find: vi.fn().mockResolvedValue([]),
      save: vi.fn(async (_entity: unknown, values: object) => values),
    };
    const repository = {
      manager: {
        transaction: vi.fn(async (work: (manager: unknown) => unknown) =>
          work(txManager),
        ),
      },
    } as unknown as Repository<Order>;
    const { service } = setup('20.00', repository);

    await expect(
      service.cancel(customerId, order.id, { status: 'CANCELLED' }),
    ).resolves.toMatchObject({
      id: order.id,
      status: 'CANCELLED',
    });
    expect(txManager.findOne).toHaveBeenCalledWith(
      Order,
      expect.objectContaining({
        where: { id: order.id, customerId },
        lock: { mode: 'pessimistic_write' },
      }),
    );
    expect(txManager.find).toHaveBeenCalled();
  });

  it('lists all orders for admin with optional status filter', async () => {
    const order = Object.assign(new Order(), {
      id: randomUUID(),
      customerId: randomUUID(),
      source: 'CATALOG',
      status: 'CONFIRMED',
      shippingAddress: address,
      subtotal: '150.00',
      shippingFee: '20.00',
      total: '170.00',
      currency: 'SYP',
      createdAt: new Date(),
      updatedAt: new Date(),
      items: [
        Object.assign(new OrderItem(), {
          id: randomUUID(),
          orderId: 'order-id',
          productVariantId: randomUUID(),
          quoteId: null,
          titleSnapshot: 'Knob',
          materialSnapshot: 'PETG',
          colorSnapshot: 'Black',
          quantity: 1,
          unitPrice: '150.00',
          lineTotal: '150.00',
          estimatedCost: '80.00',
          fulfillmentMode: 'IN_STOCK',
          estimatedProductionDays: null,
          review: null,
        }),
      ],
    });
    const customer = { id: order.customerId, ...contact };
    const repeated = Object.assign(new Order(), order, { id: randomUUID() });
    const missing = Object.assign(new Order(), order, {
      id: randomUUID(),
      customerId: randomUUID(),
    });
    const user = { ...customer, credentialVersion: 1, role: 'CUSTOMER' };
    const find = vi.fn().mockResolvedValue([user]);
    const findCustomer = vi
      .fn()
      .mockResolvedValueOnce(user)
      .mockResolvedValue(null);
    const findAndCount = vi
      .fn()
      .mockResolvedValueOnce([[order, repeated, missing], 3])
      .mockResolvedValueOnce([[], 3]);
    const repository = {
      findAndCount,
      findOne: vi.fn().mockResolvedValueOnce(order).mockResolvedValue(missing),
      manager: { find, findOne: findCustomer },
    } as unknown as Repository<Order>;
    const { service } = setup('20.00', repository);

    const page = await service.listForAdmin({
      page: 1,
      limit: 20,
      status: 'CONFIRMED',
    });
    expect(page).toMatchObject({
      data: [
        expect.objectContaining({
          id: order.id,
          customerId: customer.id,
          shippingAddress: address,
          status: 'CONFIRMED',
          items: [expect.objectContaining({ estimatedCost: '80.00' })],
        }),
        { id: repeated.id },
        { id: missing.id, customerId: missing.customerId },
      ],
      pagination: { page: 1, limit: 20, total: 3 },
    });
    expect(page.data.map((row) => row.customer)).toEqual([
      customer,
      customer,
      null,
    ]);
    await expect(service.getForAdmin(order.id)).resolves.toEqual(page.data[0]);
    await expect(service.getForAdmin(missing.id)).resolves.toEqual(page.data[2]);
    expect(findCustomer).toHaveBeenNthCalledWith(1, User, {
      where: { id: customer.id },
      select: customerSelect,
    });
    expect(findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'CONFIRMED' },
        order: { createdAt: 'DESC', id: 'ASC' },
        relationLoadStrategy: 'query',
      }),
    );
    await expect(service.listForAdmin({ page: 2, limit: 20 })).resolves.toEqual({
      data: [],
      pagination: { page: 2, limit: 20, total: 3 },
    });
    expect(find).toHaveBeenCalledExactlyOnceWith(User, {
      where: { id: In([customer.id, missing.customerId]) },
      select: customerSelect,
    });
  });

  it('lets admin advance CONFIRMED to IN_PROGRESS', async () => {
    let committed = false;
    const order = Object.assign(new Order(), {
      id: randomUUID(),
      customerId: randomUUID(),
      source: 'CATALOG',
      status: 'CONFIRMED',
      shippingAddress: address,
      subtotal: '150.00',
      shippingFee: '20.00',
      total: '170.00',
      currency: 'SYP',
    });
    const item = Object.assign(new OrderItem(), {
      id: randomUUID(),
      orderId: order.id,
      productVariantId: randomUUID(),
      quoteId: null,
      titleSnapshot: 'Knob',
      materialSnapshot: 'PETG',
      colorSnapshot: 'Black',
      quantity: 1,
      unitPrice: '150.00',
      lineTotal: '150.00',
      estimatedCost: '80.00',
      fulfillmentMode: 'IN_STOCK',
      estimatedProductionDays: null,
      review: null,
    });
    const customer = { id: order.customerId, ...contact };
    const txManager = {
      findOne: vi.fn((entity: unknown) => {
        expect(committed).toBe(false);
        return entity === Order ? order : { ...customer, isVerified: true };
      }),
      find: vi.fn().mockResolvedValue([item]),
      save: vi.fn(async (_entity: unknown, values: object) => values),
      insert: vi.fn(() => {
        expect(committed).toBe(false);
      }),
    };
    const transaction = vi.fn(async (work: (manager: unknown) => unknown) => {
      const result = await work(txManager);
      committed = true;
      return result;
    });
    const repository = {
      manager: { transaction },
    } as unknown as Repository<Order>;
    const { service, notifications } = setup('20.00', repository);
    const enqueue = vi
      .spyOn(notifications, 'enqueue')
      .mockImplementation(async () => {
        expect(committed).toBe(true);
      });

    const response = await service.advanceForAdmin(order.id, {
      status: 'IN_PROGRESS',
    });
    expect(response).toMatchObject({
      id: order.id,
      status: 'IN_PROGRESS',
      items: [expect.objectContaining({ estimatedCost: '80.00' })],
    });
    expect(response.customer).toEqual(customer);
    expect(txManager.findOne).toHaveBeenNthCalledWith(1, Order, {
      where: { id: order.id },
      lock: { mode: 'pessimistic_write' },
    });
    expect(txManager.findOne).toHaveBeenNthCalledWith(2, User, {
      where: { id: customer.id },
      select: customerSelect,
    });
    expect(enqueue).toHaveBeenCalledExactlyOnceWith({
      orderId: order.id,
      from: 'CONFIRMED',
      to: 'IN_PROGRESS',
    });
    expect(txManager.insert).toHaveBeenCalledExactlyOnceWith(Notification, {
      recipientId: order.customerId,
      orderId: order.id,
      type: 'ORDER_STATUS_CHANGED',
      orderStatus: 'IN_PROGRESS',
      title: 'بدأ العمل على طلبك',
      message: 'بدأ فريقنا العمل على تجهيز طلبك.',
    });

    order.status = 'CONFIRMED';
    committed = false;
    enqueue.mockClear();
    const failedCommit = new Error('Transaction commit failed');
    transaction.mockImplementationOnce(async (work) => {
      await work(txManager);
      throw failedCommit;
    });
    await expect(
      service.advanceForAdmin(order.id, { status: 'IN_PROGRESS' }),
    ).rejects.toThrow(failedCommit);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('allows CONFIRMED→READY_FOR_DELIVERY when every item is IN_STOCK', async () => {
    const order = Object.assign(new Order(), {
      id: randomUUID(),
      customerId: randomUUID(),
      source: 'CATALOG',
      status: 'CONFIRMED',
      shippingAddress: address,
      subtotal: '150.00',
      shippingFee: '20.00',
      total: '170.00',
      currency: 'SYP',
    });
    const item = Object.assign(new OrderItem(), {
      id: randomUUID(),
      orderId: order.id,
      productVariantId: randomUUID(),
      quoteId: null,
      titleSnapshot: 'Knob',
      materialSnapshot: 'PETG',
      colorSnapshot: 'Black',
      quantity: 1,
      unitPrice: '150.00',
      lineTotal: '150.00',
      estimatedCost: null,
      fulfillmentMode: 'IN_STOCK',
      estimatedProductionDays: null,
      review: null,
    });
    const txManager = {
      findOne: vi.fn().mockResolvedValueOnce(order).mockResolvedValue(null),
      find: vi.fn().mockResolvedValue([item]),
      save: vi.fn(async (_entity: unknown, values: object) => values),
      insert: vi.fn(),
    };
    const repository = {
      manager: {
        transaction: vi.fn(async (work: (manager: unknown) => unknown) =>
          work(txManager),
        ),
      },
    } as unknown as Repository<Order>;
    const { service } = setup('20.00', repository);

    await expect(
      service.advanceForAdmin(order.id, { status: 'READY_FOR_DELIVERY' }),
    ).resolves.toMatchObject({ status: 'READY_FOR_DELIVERY', customer: null });
  });

  it('rejects invalid admin status transitions', async () => {
    const order = Object.assign(new Order(), {
      id: randomUUID(),
      customerId: randomUUID(),
      source: 'CATALOG',
      status: 'PENDING_PAYMENT',
      shippingAddress: address,
      subtotal: '150.00',
      shippingFee: '20.00',
      total: '170.00',
      currency: 'SYP',
    });
    const item = Object.assign(new OrderItem(), {
      id: randomUUID(),
      orderId: order.id,
      productVariantId: randomUUID(),
      quoteId: null,
      titleSnapshot: 'Knob',
      materialSnapshot: 'PETG',
      colorSnapshot: 'Black',
      quantity: 1,
      unitPrice: '150.00',
      lineTotal: '150.00',
      estimatedCost: null,
      fulfillmentMode: 'IN_STOCK',
      estimatedProductionDays: null,
      review: null,
    });
    const txManager = {
      findOne: vi.fn().mockResolvedValue(order),
      find: vi.fn().mockResolvedValue([item]),
      save: vi.fn(),
      insert: vi.fn(),
    };
    const repository = {
      manager: {
        transaction: vi.fn(async (work: (manager: unknown) => unknown) =>
          work(txManager),
        ),
      },
    } as unknown as Repository<Order>;
    const { service } = setup('20.00', repository);

    await expect(
      service.advanceForAdmin(order.id, { status: 'SHIPPED' }),
    ).rejects.toMatchObject({
      status: 409,
      response: expect.objectContaining({ code: 'INVALID_STATE' }),
    });
    expect(txManager.save).not.toHaveBeenCalled();
    expect(txManager.insert).not.toHaveBeenCalled();
  });
});
