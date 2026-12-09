import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { DataSource, In } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { Notification } from '../src/notifications/notification.entity.js';
import type { CreateCatalogOrderDto } from '../src/orders/dto/create-catalog-order.dto.js';
import { OrderItem } from '../src/orders/order-item.entity.js';
import { Order } from '../src/orders/order.entity.js';
import { PaymentAttempt } from '../src/payments/payment-attempt.entity.js';
import { ProductVariant } from '../src/product-variants/product-variant.entity.js';
import { Product } from '../src/products/entities/product.entity.js';
import {
  createAuthFixtures,
  createPostgresHarness,
  csrfPath,
  fixtureShippingAddress as shippingAddress,
  loginPath,
  raceWhileLocked,
} from './support/postgres-harness.js';

const ordersPath = '/api/v1/orders';
const notificationsPath = '/api/v1/notifications';

describe('Catalog Orders with migrated PostgreSQL', () => {
  let harness: ReturnType<typeof createPostgresHarness>;
  let dataSource: DataSource;
  let auth: Awaited<ReturnType<typeof createAuthFixtures>>;

  beforeEach(async () => {
    harness = createPostgresHarness({ mockPayments: true });
    const app = await harness.start();
    dataSource = app.get(DataSource);
    auth = await createAuthFixtures(app);
  }, 45_000);

  afterEach(() => harness.stop());

  async function seedCatalog(hingeStock = 5) {
    const product = await dataSource.getRepository(Product).save({
      title: 'Replacement hinge',
      description: 'Catalog checkout fixture',
      isActive: true,
    });
    const [hinge, pin] = await dataSource.getRepository(ProductVariant).save(
      [
        { color: 'Black', price: '12.35', stockQuantity: hingeStock },
        { color: 'Blue', price: '2.05', stockQuantity: 8 },
      ].map((variant) => ({
        ...variant,
        productId: product.id,
        sku: randomUUID(),
        material: 'PETG',
        unitCost: '0.50',
        fulfillmentMode: 'IN_STOCK' as const,
        isActive: true,
      })),
    );
    return { product, hinge, pin };
  }

  function checkout(variantId: string, quantity = 2) {
    return { items: [{ variantId, quantity }], shippingAddress };
  }

  function placeOrder(
    customer: Awaited<ReturnType<typeof auth.signIn>>,
    body: CreateCatalogOrderDto,
    key = randomUUID(),
  ) {
    return customer.agent
      .post(ordersPath)
      .set('Idempotency-Key', key)
      .set('X-CSRF-Token', customer.token)
      .send(body);
  }

  function payForOrder(
    customer: Awaited<ReturnType<typeof auth.signIn>>,
    orderId: string,
    key = randomUUID(),
    testScenario: 'SUCCESS' | 'FAILURE' = 'SUCCESS',
  ) {
    return customer.agent
      .post(`${ordersPath}/${orderId}/payment-attempts`)
      .set('Idempotency-Key', key)
      .set('X-CSRF-Token', customer.token)
      .send({ testScenario });
  }

  it('requires verified login, a session cookie, and a matching post-login CSRF token', async () => {
    const { hinge } = await seedCatalog();
    const body = checkout(hinge.id);
    const anonymous = auth.client();
    const { body: bootstrap } = await anonymous.get(csrfPath).expect(200);
    const key = randomUUID();

    await anonymous
      .post(ordersPath)
      .set('Idempotency-Key', key)
      .set('X-CSRF-Token', bootstrap.csrfToken)
      .send(body)
      .expect(401);

    const unverified = await auth.seedUser(UserRole.CUSTOMER, false);
    const { body: blocked } = await anonymous
      .post(loginPath)
      .set('X-CSRF-Token', bootstrap.csrfToken)
      .send({ email: unverified.email, password: auth.password })
      .expect(403);
    expect(blocked.error.code).toBe('EMAIL_NOT_VERIFIED');
    await anonymous.get(ordersPath).expect(401);

    const user = await auth.seedUser();
    const customer = await auth.signIn(user);
    const { body: missing } = await customer.agent
      .post(ordersPath)
      .set('Idempotency-Key', key)
      .send(body)
      .expect(403);
    expect(missing.error.code).toBe('CSRF_TOKEN_INVALID');

    const { body: stale } = await placeOrder(
      { ...customer, token: customer.anonymousToken },
      body,
      key,
    ).expect(403);
    expect(stale.error.code).toBe('CSRF_TOKEN_INVALID');
    await expect(
      dataSource.getRepository(Order).countBy({ customerId: user.id }),
    ).resolves.toBe(0);

    const { body: created } = await placeOrder(customer, body, key).expect(201);
    expect(created).toMatchObject({
      customerId: user.id,
      status: 'PENDING_PAYMENT',
    });
  });

  it('persists server-owned prices and one shipping fee, replays checkout, and rejects key reuse', async () => {
    const user = await auth.seedUser();
    const customer = await auth.signIn(user);
    const { product, hinge, pin } = await seedCatalog();
    const cart = checkout(hinge.id, 3);
    cart.items.push({ variantId: pin.id, quantity: 2 });
    const key = randomUUID();

    const tampered = {
      ...cart,
      subtotal: '0.01',
      shippingFee: '0.00',
      total: '0.01',
      items: [{ ...cart.items[0], unitPrice: '0.01' }],
    };
    const { body: invalid } = await placeOrder(customer, tampered, key).expect(
      400,
    );
    expect(invalid.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: {
        fields: expect.arrayContaining(
          ['subtotal', 'shippingFee', 'total', 'items.0.unitPrice'].map(
            (field) => expect.objectContaining({ field }),
          ),
        ),
      },
    });

    const { body: unavailable } = await placeOrder(
      customer,
      checkout(hinge.id, 6),
      key,
    ).expect(409);
    expect(unavailable.error.code).toBe('INSUFFICIENT_STOCK');
    const orders = dataSource.getRepository(Order);
    await expect(orders.countBy({ customerId: user.id })).resolves.toBe(0);

    const { body: created } = await placeOrder(customer, cart, key).expect(201);
    const totals = {
      subtotal: '41.15',
      shippingFee: '4.75',
      total: '45.90',
      currency: 'SYP',
    };
    expect(created).toMatchObject({
      customerId: user.id,
      source: 'CATALOG',
      status: 'PENDING_PAYMENT',
      shippingAddress,
      ...totals,
    });
    const lines = [
      {
        productVariantId: hinge.id,
        unitPrice: '12.35',
        quantity: 3,
        lineTotal: '37.05',
        fulfillmentMode: 'IN_STOCK',
      },
      {
        productVariantId: pin.id,
        unitPrice: '2.05',
        quantity: 2,
        lineTotal: '4.10',
        fulfillmentMode: 'IN_STOCK',
      },
    ];
    expect(created.items).toHaveLength(2);
    expect(created.items).toEqual(
      expect.arrayContaining(
        lines.map((line) =>
          expect.objectContaining({ ...line, title: product.title }),
        ),
      ),
    );

    const variants = dataSource.getRepository(ProductVariant);
    await expect(
      variants.findOneByOrFail({ id: hinge.id }),
    ).resolves.toMatchObject({
      stockQuantity: 5,
    });
    await variants.update({ id: hinge.id }, { price: '99.00' });
    const { body: replayed } = await placeOrder(customer, cart, key).expect(
      200,
    );
    expect(replayed).toEqual({
      ...created,
      items: expect.arrayContaining(created.items),
    });
    expect(replayed.items).toHaveLength(2);

    const changedCarts = [
      { ...cart, items: [{ ...cart.items[0], quantity: 2 }, cart.items[1]] },
      { ...cart, shippingAddress: { ...shippingAddress, city: 'Aleppo' } },
    ];
    for (const changed of changedCarts) {
      const { body: conflict } = await placeOrder(
        customer,
        changed,
        key,
      ).expect(409);
      expect(conflict.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
    }

    await expect(orders.findBy({ customerId: user.id })).resolves.toMatchObject(
      [{ id: created.id, ...totals }],
    );
    await expect(
      dataSource.getRepository(OrderItem).findBy({ orderId: created.id }),
    ).resolves.toEqual(
      expect.arrayContaining(
        lines.map((line) =>
          expect.objectContaining({ ...line, titleSnapshot: product.title }),
        ),
      ),
    );
    await expect(
      dataSource.getRepository(OrderItem).countBy({ orderId: created.id }),
    ).resolves.toBe(2);
  });

  it('scopes list, detail, cancellation, and checkout keys to the owning customer', async () => {
    const owner = await auth.signIn(await auth.seedUser());
    const other = await auth.signIn(await auth.seedUser());
    const { hinge } = await seedCatalog();
    const body = checkout(hinge.id);
    const key = randomUUID();

    const { body: owned } = await placeOrder(owner, body, key).expect(201);
    const { body: separate } = await placeOrder(other, body, key).expect(201);
    expect(separate.id).not.toBe(owned.id);
    const path = `${ordersPath}/${owned.id}`;
    const { body: list } = await other.agent.get(ordersPath).expect(200);
    expect(list.data).toMatchObject([{ id: separate.id }]);
    expect(list.pagination).toEqual({ page: 1, limit: 20, total: 1 });
    await owner.agent.get(path).expect(200, owned);
    const { body: hidden } = await other.agent.get(path).expect(404);
    expect(hidden.error.code).toBe('NOT_FOUND');

    const cancel = { status: 'CANCELLED' };
    const { body: denied } = await other.agent
      .patch(path)
      .set('X-CSRF-Token', other.token)
      .send(cancel)
      .expect(404);
    expect(denied.error.code).toBe('NOT_FOUND');
    await owner.agent.get(path).expect(200, owned);

    const { body: cancelled } = await owner.agent
      .patch(path)
      .set('X-CSRF-Token', owner.token)
      .send(cancel)
      .expect(200);
    expect(cancelled.status).toBe('CANCELLED');
    const { body: conflict } = await owner.agent
      .patch(path)
      .set('X-CSRF-Token', owner.token)
      .send(cancel)
      .expect(409);
    expect(conflict.error.code).toBe('INVALID_STATE');
    await expect(
      dataSource.getRepository(Order).findOneByOrFail({ id: owned.id }),
    ).resolves.toMatchObject({ status: 'CANCELLED' });
    const notices = await dataSource
      .getRepository(Notification)
      .findBy({ orderId: owned.id });
    expect(notices.map(({ type }) => type).sort()).toEqual([
      'ORDER_CANCELLED',
      'ORDER_CREATED',
    ]);
  });

  it('limits fulfillment to Admin and advances a stock order after one simulated payment', async () => {
    const customer = await auth.signIn(await auth.seedUser());
    const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const { hinge } = await seedCatalog();
    const { body: order } = await placeOrder(
      customer,
      checkout(hinge.id),
    ).expect(201);
    const path = `/api/v1/admin/orders/${order.id}`;
    const advance = (actor: typeof admin, status: string) =>
      actor.agent.patch(path).set('X-CSRF-Token', actor.token).send({ status });

    const { body: forbidden } = await advance(
      customer,
      'READY_FOR_DELIVERY',
    ).expect(403);
    expect(forbidden.error.code).toBe('FORBIDDEN');
    const { body: unpaid } = await advance(admin, 'READY_FOR_DELIVERY').expect(
      409,
    );
    expect(unpaid.error.code).toBe('INVALID_STATE');

    const key = randomUUID();
    const pay = () => payForOrder(customer, order.id, key);
    const { body: paid } = await pay().expect(201);
    expect(paid).toMatchObject({
      order: { id: order.id, status: 'CONFIRMED' },
      attempt: {
        orderId: order.id,
        status: 'SUCCEEDED',
        amount: order.total,
        currency: 'SYP',
      },
    });
    await pay().expect(200, paid);
    await expect(
      dataSource.getRepository(PaymentAttempt).findBy({ orderId: order.id }),
    ).resolves.toMatchObject([{ id: paid.attempt.id, status: 'SUCCEEDED' }]);
    await expect(
      dataSource
        .getRepository(ProductVariant)
        .findOneByOrFail({ id: hinge.id }),
    ).resolves.toMatchObject({ stockQuantity: 3 });

    const { body: skipped } = await advance(admin, 'DELIVERED').expect(409);
    expect(skipped.error.code).toBe('INVALID_STATE');
    const { body: paidCancellation } = await customer.agent
      .patch(`${ordersPath}/${order.id}`)
      .set('X-CSRF-Token', customer.token)
      .send({ status: 'CANCELLED' })
      .expect(409);
    expect(paidCancellation.error.code).toBe('INVALID_STATE');

    for (const status of ['READY_FOR_DELIVERY', 'SHIPPED', 'DELIVERED']) {
      const { body } = await advance(admin, status).expect(200);
      expect(body).toMatchObject({ id: order.id, status });
    }
    await expect(
      dataSource.getRepository(Order).findOneByOrFail({ id: order.id }),
    ).resolves.toMatchObject({ status: 'DELIVERED' });
  });

  it('creates one order and one item when two sessions check out with the same key', async () => {
    const user = await auth.seedUser();
    const first = await auth.signIn(user);
    const second = await auth.signIn(user);
    const { hinge } = await seedCatalog();
    const cart = checkout(hinge.id);
    const key = randomUUID();

    const [replay, created] = (
      await raceWhileLocked(
        dataSource,
        (locker) => locker.query('LOCK TABLE orders IN SHARE MODE'),
        [placeOrder(first, cart, key), placeOrder(second, cart, key)],
      )
    ).sort((a, b) => a.status - b.status);

    expect([replay.status, created.status]).toEqual([200, 201]);
    expect(replay.body).toEqual(created.body);
    const orderId: string = created.body.id;
    await expect(
      dataSource.getRepository(Order).findBy({ customerId: user.id }),
    ).resolves.toMatchObject([{ id: orderId, status: 'PENDING_PAYMENT' }]);
    await expect(
      dataSource.getRepository(OrderItem).findBy({ orderId }),
    ).resolves.toMatchObject([{ productVariantId: hinge.id, quantity: 2 }]);
    await expect(
      dataSource
        .getRepository(ProductVariant)
        .findOneByOrFail({ id: hinge.id }),
    ).resolves.toMatchObject({ stockQuantity: 5 });
  });

  it('allows only one customer to pay for the last unit and preserves the losing cart', async () => {
    const first = await auth.signIn(await auth.seedUser());
    const second = await auth.signIn(await auth.seedUser());
    const { hinge, pin } = await seedCatalog(1);
    const cart = checkout(hinge.id, 1);
    cart.items.push({ variantId: pin.id, quantity: 1 });
    const { body: firstOrder } = await placeOrder(first, cart).expect(201);
    const { body: secondOrder } = await placeOrder(second, cart).expect(201);
    const orderIds: string[] = [firstOrder.id, secondOrder.id];

    const results = await raceWhileLocked(
      dataSource,
      (locker) =>
        locker.manager.findOneOrFail(ProductVariant, {
          where: { id: hinge.id },
          lock: { mode: 'pessimistic_write' },
        }),
      [payForOrder(first, orderIds[0]), payForOrder(second, orderIds[1])],
    );
    const [paid, rejected] = results.toSorted((a, b) => a.status - b.status);
    expect([paid.status, rejected.status]).toEqual([201, 409]);
    expect(rejected.body.error.code).toBe('OUT_OF_STOCK');
    const winner = orderIds[results.indexOf(paid)];
    const loser = orderIds[results.indexOf(rejected)];
    expect(paid.body.order).toMatchObject({ id: winner, status: 'CONFIRMED' });
    const orders = dataSource.getRepository(Order);
    await expect(orders.findOneByOrFail({ id: winner })).resolves.toMatchObject(
      { status: 'CONFIRMED' },
    );
    await expect(orders.findOneByOrFail({ id: loser })).resolves.toMatchObject({
      status: 'PENDING_PAYMENT',
    });
    await expect(
      dataSource
        .getRepository(PaymentAttempt)
        .findBy({ orderId: In(orderIds) }),
    ).resolves.toMatchObject([
      { id: paid.body.attempt.id, orderId: winner, status: 'SUCCEEDED' },
    ]);
    const variants = dataSource.getRepository(ProductVariant);
    await expect(
      variants.findOneByOrFail({ id: hinge.id }),
    ).resolves.toMatchObject({ stockQuantity: 0 });
    await expect(
      variants.findOneByOrFail({ id: pin.id }),
    ).resolves.toMatchObject({ stockQuantity: 7 });
    await expect(
      dataSource.getRepository(OrderItem).countBy({ orderId: loser }),
    ).resolves.toBe(2);
  });

  it.each([
    { keyMode: 'identical', otherStatus: 200 },
    { keyMode: 'different', otherStatus: 409 },
  ])(
    'deducts stock and records one successful payment for concurrent $keyMode keys',
    async ({ keyMode, otherStatus }) => {
      const user = await auth.seedUser();
      const first = await auth.signIn(user);
      const second = await auth.signIn(user);
      const { hinge } = await seedCatalog();
      const { body } = await placeOrder(first, checkout(hinge.id)).expect(201);
      const orderId: string = body.id;
      const key = randomUUID();

      const results = await raceWhileLocked(
        dataSource,
        (locker) =>
          locker.manager.findOneOrFail(Order, {
            where: { id: orderId },
            lock: { mode: 'pessimistic_write' },
          }),
        [
          payForOrder(first, orderId, key),
          payForOrder(
            second,
            orderId,
            keyMode === 'identical' ? key : randomUUID(),
          ),
        ],
      );
      expect(results.map(({ status }) => status)).toEqual(
        expect.arrayContaining([201, otherStatus]),
      );
      const paid = results.find(({ status }) => status === 201)!;
      const other = results.find(({ status }) => status === otherStatus)!;
      if (keyMode === 'identical') expect(other.body).toEqual(paid.body);
      else expect(other.body.error.code).toBe('INVALID_STATE');
      await expect(
        dataSource.getRepository(Order).findOneByOrFail({ id: orderId }),
      ).resolves.toMatchObject({ status: 'CONFIRMED' });
      await expect(
        dataSource.getRepository(PaymentAttempt).findBy({ orderId }),
      ).resolves.toMatchObject([
        { id: paid.body.attempt.id, status: 'SUCCEEDED', amount: body.total },
      ]);
      await expect(
        dataSource
          .getRepository(ProductVariant)
          .findOneByOrFail({ id: hinge.id }),
      ).resolves.toMatchObject({ stockQuantity: 3 });
    },
  );

  it('serializes competing Admin transitions and rejects an invalid follow-up', async () => {
    const owner = await auth.seedUser();
    const customer = await auth.signIn(owner);
    const first = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const second = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const { hinge } = await seedCatalog();
    const { body } = await placeOrder(customer, checkout(hinge.id)).expect(201);
    const orderId: string = body.id;
    await payForOrder(customer, orderId).expect(201);
    const advance = (admin: typeof first, status: string) =>
      admin.agent
        .patch(`/api/v1/admin/orders/${orderId}`)
        .set('X-CSRF-Token', admin.token)
        .send({ status });

    const [advanced, rejected] = (
      await raceWhileLocked(
        dataSource,
        (locker) =>
          locker.manager.findOneOrFail(Order, {
            where: { id: orderId },
            lock: { mode: 'pessimistic_write' },
          }),
        [
          advance(first, 'READY_FOR_DELIVERY'),
          advance(second, 'READY_FOR_DELIVERY'),
        ],
      )
    ).sort((a, b) => a.status - b.status);
    expect([advanced.status, rejected.status]).toEqual([200, 409]);
    expect(advanced.body).toMatchObject({
      id: orderId,
      status: 'READY_FOR_DELIVERY',
    });
    expect(rejected.body.error.code).toBe('INVALID_STATE');
    const { body: skipped } = await advance(second, 'DELIVERED').expect(409);
    expect(skipped.error.code).toBe('INVALID_STATE');
    await expect(
      dataSource.getRepository(Order).findOneByOrFail({ id: orderId }),
    ).resolves.toMatchObject({ status: 'READY_FOR_DELIVERY' });
    const notifications = dataSource.getRepository(Notification);
    const [notification, ...duplicates] = await notifications.findBy({
      orderId,
      type: 'ORDER_STATUS_CHANGED',
    });
    expect(duplicates).toEqual([]);
    expect(notification).toMatchObject({
      recipientId: owner.id,
      orderStatus: 'READY_FOR_DELIVERY',
      type: 'ORDER_STATUS_CHANGED',
      readAt: null,
    });
    await expect(
      notifications.insert({
        recipientId: owner.id,
        orderId,
        orderStatus: 'READY_FOR_DELIVERY',
        type: 'ORDER_STATUS_CHANGED',
        title: notification.title,
        message: notification.message,
      }),
    ).rejects.toMatchObject({
      driverError: {
        code: '23505',
        constraint: 'notifications_order_status_uq',
      },
    });
  });

  it('rolls back the order when notification insertion fails and permits a retry', async () => {
    const customer = await auth.signIn(await auth.seedUser());
    const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const { hinge } = await seedCatalog();
    const { body } = await placeOrder(customer, checkout(hinge.id)).expect(201);
    const orderId: string = body.id;
    await payForOrder(customer, orderId).expect(201);
    const advance = () =>
      admin.agent
        .patch(`/api/v1/admin/orders/${orderId}`)
        .set('X-CSRF-Token', admin.token)
        .send({ status: 'IN_PROGRESS' });

    await dataSource.query(`
      ALTER TABLE notifications ADD CONSTRAINT e2e_reject_in_progress
      CHECK (order_status <> 'IN_PROGRESS')
    `);
    await advance().expect(500);
    await expect(
      dataSource.getRepository(Order).findOneByOrFail({ id: orderId }),
    ).resolves.toMatchObject({ status: 'CONFIRMED' });
    await expect(
      dataSource
        .getRepository(Notification)
        .countBy({ orderId, type: 'ORDER_STATUS_CHANGED' }),
    ).resolves.toBe(0);
    await customer.agent
      .get(`${notificationsPath}/unread-count`)
      .expect(200, { count: 0 });

    await dataSource.query(
      'ALTER TABLE notifications DROP CONSTRAINT e2e_reject_in_progress',
    );
    await advance().expect(200);
    await expect(
      dataSource
        .getRepository(Notification)
        .countBy({ orderId, type: 'ORDER_STATUS_CHANGED' }),
    ).resolves.toBe(1);
  });

  it('paginates durable notifications and scopes concurrent reads without Redis', async () => {
    const owner = await auth.seedUser();
    const customer = await auth.signIn(owner);
    const other = await auth.signIn(await auth.seedUser());
    const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const { hinge } = await seedCatalog();
    const makeOrder = async (actor: typeof customer) => {
      const { body } = await placeOrder(actor, checkout(hinge.id, 1)).expect(
        201,
      );
      const id: string = body.id;
      await payForOrder(actor, id).expect(201);
      return id;
    };
    const orderId = await makeOrder(customer);
    const otherOrderId = await makeOrder(other);
    const advance = (id: string, status: string) =>
      admin.agent
        .patch(`/api/v1/admin/orders/${id}`)
        .set('X-CSRF-Token', admin.token)
        .send({ status })
        .expect(200);
    await advance(orderId, 'READY_FOR_DELIVERY');
    await advance(orderId, 'SHIPPED');
    await advance(orderId, 'DELIVERED');
    await advance(otherOrderId, 'IN_PROGRESS');

    const notifications = dataSource.getRepository(Notification);
    const older = new Date('2026-12-06T12:30:00.000Z');
    const newer = new Date('2026-12-06T12:31:00.000Z');
    await notifications.update({ orderId }, { createdAt: older });
    await notifications.update(
      { orderId, orderStatus: 'READY_FOR_DELIVERY' },
      { createdAt: newer },
    );
    const stored = await notifications.find({
      where: { orderId, type: 'ORDER_STATUS_CHANGED' },
      order: { createdAt: 'DESC', id: 'DESC' },
    });
    expect(stored).toHaveLength(3);
    const [first, ...tied] = stored;
    expect(tied.map(({ id }) => id)).toEqual(
      tied
        .map(({ id }) => id)
        .sort()
        .reverse(),
    );

    // Sign back in to prove the inbox belongs to the account, beyond the original session.
    const reader = await auth.signIn(owner);
    await reader.agent.get(`${notificationsPath}?limit=1`).expect(200, {
      data: [
        {
          id: first.id,
          orderId,
          type: 'ORDER_STATUS_CHANGED',
          title: 'طلبك جاهز للتسليم',
          message: 'أصبح طلبك جاهزاً للتسليم.',
          readAt: null,
          createdAt: newer.toISOString(),
        },
      ],
      pagination: { page: 1, limit: 1, total: 3 },
    });
    for (const [index, expected] of tied.entries()) {
      const { body } = await reader.agent
        .get(`${notificationsPath}?page=${index + 2}&limit=1`)
        .expect(200);
      expect(body.data.map(({ id }: { id: string }) => id)).toEqual([
        expected.id,
      ]);
      expect(body.pagination).toEqual({ page: index + 2, limit: 1, total: 3 });
    }
    await reader.agent.get(`${notificationsPath}?page=4&limit=1`).expect(200, {
      data: [],
      pagination: { page: 4, limit: 1, total: 3 },
    });
    const count = (actor: typeof customer, expected: number) =>
      actor.agent
        .get(`${notificationsPath}/unread-count`)
        .expect(200, { count: expected });
    const read = (actor: typeof customer, token = actor.token) =>
      actor.agent
        .patch(`${notificationsPath}/${first.id}/read`)
        .set('X-CSRF-Token', token);
    await count(reader, 3);
    await count(other, 1);
    await count(admin, 0);
    const foreign = await read(other).expect(404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');
    await read(admin).expect(404);
    const stale = await read(reader, reader.anonymousToken).expect(403);
    expect(stale.body.error.code).toBe('CSRF_TOKEN_INVALID');
    await count(reader, 3);

    const [a, b] = await raceWhileLocked(
      dataSource,
      (locker) =>
        locker.manager.findOneOrFail(Notification, {
          where: { id: first.id },
          lock: { mode: 'pessimistic_write' },
        }),
      [read(reader), read(customer)],
    );
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body).toEqual(b.body);
    expect(a.body.readAt).toEqual(expect.any(String));
    expect(new Date(a.body.readAt).toISOString()).toBe(a.body.readAt);
    await read(reader).expect(200, a.body);
    await count(reader, 2);
    const markAll = () =>
      reader.agent
        .patch(`${notificationsPath}/read-all`)
        .set('X-CSRF-Token', reader.token);
    await markAll().expect(200, { updatedCount: 2 });
    await markAll().expect(200, { updatedCount: 0 });
    await count(reader, 0);
    await count(other, 1);
    await read(reader).expect(200, a.body);
    const otherInbox = await other.agent.get(notificationsPath).expect(200);
    expect(otherInbox.body.data).toMatchObject([
      { orderId: otherOrderId, readAt: null },
    ]);
    const anonymous = auth.client();
    await anonymous.get(notificationsPath).expect(401);
  });

  it('preserves a failed attempt and deducts stock only on a subsequent successful payment', async () => {
    const customer = await auth.signIn(await auth.seedUser());
    const { hinge } = await seedCatalog();
    const { body } = await placeOrder(customer, checkout(hinge.id)).expect(201);
    const orderId: string = body.id;
    const attempts = dataSource.getRepository(PaymentAttempt);
    const orders = dataSource.getRepository(Order);
    const variants = dataSource.getRepository(ProductVariant);
    const key = randomUUID();
    const { body: failed } = await payForOrder(
      customer,
      orderId,
      key,
      'FAILURE',
    ).expect(201);
    await expect(attempts.findBy({ orderId })).resolves.toMatchObject([
      {
        id: failed.attempt.id,
        status: 'FAILED',
        failureReason: 'SIMULATED_FAILURE',
        amount: body.total,
      },
    ]);
    await expect(
      orders.findOneByOrFail({ id: orderId }),
    ).resolves.toMatchObject({ status: 'PENDING_PAYMENT' });
    await expect(
      variants.findOneByOrFail({ id: hinge.id }),
    ).resolves.toMatchObject({ stockQuantity: 5 });

    const { body: paid } = await payForOrder(customer, orderId).expect(201);
    const stored = await attempts.find({
      where: { orderId },
      order: { status: 'ASC' },
    });
    expect(stored).toMatchObject([
      {
        id: failed.attempt.id,
        status: 'FAILED',
        failureReason: 'SIMULATED_FAILURE',
        amount: body.total,
      },
      {
        id: paid.attempt.id,
        status: 'SUCCEEDED',
        failureReason: null,
        amount: body.total,
      },
    ]);
    await expect(
      orders.findOneByOrFail({ id: orderId }),
    ).resolves.toMatchObject({ status: 'CONFIRMED' });
    await expect(
      variants.findOneByOrFail({ id: hinge.id }),
    ).resolves.toMatchObject({ stockQuantity: 3 });
    const notices = await dataSource
      .getRepository(Notification)
      .findBy({ orderId });
    expect(notices.map(({ type }) => type).sort()).toEqual([
      'ORDER_CREATED',
      'PAYMENT_FAILED',
      'PAYMENT_SUCCEEDED',
    ]);
    expect(
      notices.filter(({ paymentAttemptId }) => paymentAttemptId),
    ).toHaveLength(2);
  });

  it('rolls back stock and the payment row if PostgreSQL rejects order confirmation', async () => {
    const customer = await auth.signIn(await auth.seedUser());
    const { hinge } = await seedCatalog();
    const cart = checkout(hinge.id);
    cart.shippingAddress = {
      ...shippingAddress,
      details: 'Reject confirmation in E2E',
    };
    const { body } = await placeOrder(customer, cart).expect(201);
    const orderId: string = body.id;
    const key = randomUUID();
    const attempts = dataSource.getRepository(PaymentAttempt);
    const orders = dataSource.getRepository(Order);
    const variants = dataSource.getRepository(ProductVariant);

    // Fail the final write, after the inventory update and attempt insert.
    await dataSource.query(`
      ALTER TABLE orders ADD CONSTRAINT e2e_reject_confirmation
      CHECK (status <> 'CONFIRMED' OR shipping_address->>'details' <> 'Reject confirmation in E2E')
    `);
    try {
      await payForOrder(customer, orderId, key).expect(500);
      await expect(attempts.countBy({ orderId })).resolves.toBe(0);
      await expect(
        orders.findOneByOrFail({ id: orderId }),
      ).resolves.toMatchObject({ status: 'PENDING_PAYMENT' });
      await expect(
        variants.findOneByOrFail({ id: hinge.id }),
      ).resolves.toMatchObject({ stockQuantity: 5 });
    } finally {
      await dataSource.query(
        'ALTER TABLE orders DROP CONSTRAINT e2e_reject_confirmation',
      );
    }

    const { body: paid } = await payForOrder(customer, orderId, key).expect(
      201,
    );
    await expect(attempts.findBy({ orderId })).resolves.toMatchObject([
      { id: paid.attempt.id, status: 'SUCCEEDED' },
    ]);
    await expect(
      orders.findOneByOrFail({ id: orderId }),
    ).resolves.toMatchObject({ status: 'CONFIRMED' });
    await expect(
      variants.findOneByOrFail({ id: hinge.id }),
    ).resolves.toMatchObject({ stockQuantity: 3 });
  });
});
