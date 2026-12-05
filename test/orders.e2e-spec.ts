import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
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
  loginPath,
} from './support/postgres-harness.js';

const ordersPath = '/api/v1/orders';
const shippingAddress = {
  recipientName: 'Order fixture',
  phone: '+15550100000',
  city: 'Damascus',
  details: 'Fixture street, building 12',
};

describe('Catalog Orders with migrated PostgreSQL', () => {
  const harness = createPostgresHarness({ mockPayments: true });
  let dataSource: DataSource;
  let auth: Awaited<ReturnType<typeof createAuthFixtures>>;

  beforeAll(async () => {
    const app = await harness.start();
    dataSource = app.get(DataSource);
    auth = await createAuthFixtures(app);
  }, 45_000);

  afterAll(() => harness.stop());

  async function seedCatalog() {
    const product = await dataSource.getRepository(Product).save({
      title: 'Replacement hinge',
      description: 'Catalog checkout fixture',
      isActive: true,
    });
    const [hinge, pin] = await dataSource.getRepository(ProductVariant).save(
      [
        { color: 'Black', price: '12.35', stockQuantity: 5 },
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
    const pay = () =>
      customer.agent
        .post(`${ordersPath}/${order.id}/payment-attempts`)
        .set('Idempotency-Key', key)
        .set('X-CSRF-Token', customer.token)
        .send({ testScenario: 'SUCCESS' });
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
});
