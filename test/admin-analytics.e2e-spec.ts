import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { CustomRequest } from '../src/custom-requests/custom-request.entity.js';
import { Order } from '../src/orders/order.entity.js';
import { OrderItem } from '../src/orders/order-item.entity.js';
import { PaymentAttempt } from '../src/payments/payment-attempt.entity.js';
import { ProductVariant } from '../src/product-variants/product-variant.entity.js';
import { Product } from '../src/products/entities/product.entity.js';
import { Quote } from '../src/quotes/quote.entity.js';
import { User } from '../src/users/user.entity.js';
import {
  createAuthFixtures,
  createPostgresHarness,
  fixtureShippingAddress as shippingAddress,
} from './support/postgres-harness.js';

const overviewPath = '/api/v1/admin/analytics/overview';
const ordersPath = '/api/v1/orders';
const from = '2025-01-31';
const to = '2025-02-03';
const range = { from, to };
const startUtc = '2025-01-30T21:00:00.000Z';
const endUtcExclusive = '2025-02-03T21:00:00.000Z';
const emptyOrderStatuses = {
  PENDING_PAYMENT: 0,
  CONFIRMED: 0,
  IN_PROGRESS: 0,
  READY_FOR_DELIVERY: 0,
  SHIPPED: 0,
  DELIVERED: 0,
  CANCELLED: 0,
};
const emptyRequestStatuses = {
  SUBMITTED: 0,
  UNDER_REVIEW: 0,
  NEEDS_INFO: 0,
  REJECTED: 0,
  QUOTED: 0,
};

function bucket(
  date: string,
  orderCount = 0,
  nonCancelledOrderValue = '0.00',
  paidOrderCount = 0,
  merchandiseSales = '0.00',
  successfulMockPaymentAmount = '0.00',
) {
  return {
    date,
    orderCount,
    nonCancelledOrderValue,
    paidOrderCount,
    merchandiseSales,
    successfulMockAttempts: paidOrderCount,
    successfulMockPaymentAmount,
  };
}

describe('GET admin analytics overview with migrated PostgreSQL', () => {
  let harness: ReturnType<typeof createPostgresHarness>;
  let dataSource: DataSource;
  let auth: Awaited<ReturnType<typeof createAuthFixtures>>;
  type SignedIn = Awaited<ReturnType<typeof auth.signIn>>;

  beforeEach(async () => {
    harness = createPostgresHarness({ mockPayments: true });
    const app = await harness.start();
    dataSource = app.get(DataSource);
    auth = await createAuthFixtures(app);
  }, 45_000);

  afterEach(() => harness.stop());

  async function signInAdmin() {
    return auth.signIn(await auth.seedUser(UserRole.ADMIN));
  }

  function getOverview({ agent }: SignedIn, query = {}) {
    return agent
      .get(overviewPath)
      .query({ ...range, ...query })
      .expect('Cache-Control', 'private, no-store')
      .expect(200);
  }

  function product(title: string, values: Partial<Product> = {}) {
    return dataSource.getRepository(Product).save({
      title,
      description: 'Analytics fixture',
      isActive: true,
      ...values,
    });
  }

  function variant(productId: string, values: Partial<ProductVariant> = {}) {
    const sku = randomUUID();
    return dataSource.getRepository(ProductVariant).save({
      productId,
      sku,
      color: sku,
      material: 'PETG',
      isActive: true,
      fulfillmentMode: 'IN_STOCK',
      price: '12.35',
      unitCost: '0.50',
      stockQuantity: 5,
      ...values,
    });
  }

  async function placeOrder(
    { agent, token }: SignedIn,
    items: { variantId: string; quantity: number }[],
    createdAt: string,
  ) {
    const { body } = await agent
      .post(ordersPath)
      .set('X-CSRF-Token', token)
      .set('Idempotency-Key', randomUUID())
      .send({ items, shippingAddress })
      .expect(201);
    const orderId: string = body.id;
    await dataSource
      .getRepository(Order)
      .update(orderId, { createdAt: new Date(createdAt) });
    return orderId;
  }

  async function pay(
    { agent, token }: SignedIn,
    orderId: string,
    createdAt: string,
    testScenario: 'SUCCESS' | 'FAILURE' = 'SUCCESS',
  ) {
    const { body } = await agent
      .post(`${ordersPath}/${orderId}/payment-attempts`)
      .set('X-CSRF-Token', token)
      .set('Idempotency-Key', randomUUID())
      .send({ testScenario })
      .expect(201);
    const attemptId: string = body.attempt.id;
    await dataSource
      .getRepository(PaymentAttempt)
      .update(attemptId, { createdAt: new Date(createdAt) });
  }

  it('requires a current verified ADMIN session and marks authorization errors as private', async () => {
    await auth
      .client()
      .get(overviewPath)
      .query(range)
      .expect('Cache-Control', 'private, no-store')
      .expect(401);
    const customer = await auth.signIn(await auth.seedUser());
    await customer.agent
      .get(overviewPath)
      .query(range)
      .expect('Cache-Control', 'private, no-store')
      .expect(403);

    const user = await auth.seedUser(UserRole.ADMIN);
    const admin = await auth.signIn(user);
    await getOverview(admin);
    await dataSource.getRepository(User).update(user.id, { isVerified: false });
    await admin.agent
      .get(overviewPath)
      .query(range)
      .expect('Cache-Control', 'private, no-store')
      .expect(403);
    await dataSource
      .getRepository(User)
      .update(user.id, { isVerified: true, role: UserRole.CUSTOMER });
    await admin.agent
      .get(overviewPath)
      .query(range)
      .expect('Cache-Control', 'private, no-store')
      .expect(403);
  });

  it('strictly validates query fields and accepts the 366-day limit', async () => {
    const { agent } = await signInAdmin();
    const params = `from=${from}&to=${to}`;
    const cases = [
      [`to=${to}`, 'from'],
      [`from=${from}`, 'to'],
      ['from=2025-02-29&to=2025-03-02', 'from'],
      ['from=0000-01-01&to=0000-01-01', 'from'],
      [`from=2025-1-31&to=${to}`, 'from'],
      [`from=2025-01-31T00%3A00%3A00Z&to=${to}`, 'from'],
      [`from=${from}%0A&to=${to}`, 'from'],
      [`from=${to}&to=${from}`, 'to'],
      ['from=2024-01-01&to=2025-01-01', 'to'],
      [`${params}&groupBy=week`, 'groupBy'],
      [`${params}&groupBy=`, 'groupBy'],
      [`${params}&groupBy=day&groupBy=month`, 'groupBy'],
      [`${params}&from=${from}`, 'from'],
      [
        `${params}&lowStockThreshold=2&lowStockThreshold=2`,
        'lowStockThreshold',
      ],
      [`${params}&extra=1`, 'extra'],
      [`${params}${'&'.repeat(1001)}extra=1`, 'extra'],
      [`${params}&constructor=1`, 'constructor'],
      [`${params}&lowStockThreshold%5B%5D=2`, 'lowStockThreshold[]'],
      ...[
        '',
        '-1',
        '1.0',
        '1e2',
        '%2B5',
        '%205',
        '5%0A',
        '9007199254740992',
      ].map((value) => [
        `${params}&lowStockThreshold=${value}`,
        'lowStockThreshold',
      ]),
    ];
    for (const [query, field] of cases) {
      const { body } = await agent
        .get(`${overviewPath}?${query}`)
        .expect('Cache-Control', 'private, no-store')
        .expect(400);
      expect(body.error).toMatchObject({
        code: 'VALIDATION_ERROR',
        details: { fields: [expect.objectContaining({ field })] },
      });
    }

    const { body } = await agent
      .get(overviewPath)
      .query({
        from: '2024-01-01',
        to: '2024-12-31',
        lowStockThreshold: '9007199254740991',
      })
      .expect(200);
    expect(body.range.lowStockThreshold).toBe(Number.MAX_SAFE_INTEGER);
    expect(body.timeSeries).toHaveLength(366);
    expect(body.timeSeries[59]).toEqual(bucket('2024-02-29'));
  });

  it('returns a complete empty response and uses historical Damascus DST boundaries', async () => {
    const admin = await signInAdmin();
    const { body } = await getOverview(admin, {
      from: '2022-03-25',
      to: '2022-03-25',
    });
    expect(body).toEqual({
      range: {
        from: '2022-03-25',
        to: '2022-03-25',
        timeZone: 'Asia/Damascus',
        groupBy: 'day',
        lowStockThreshold: 5,
        startUtc: '2022-03-24T22:00:00.000Z',
        endUtcExclusive: '2022-03-25T21:00:00.000Z',
      },
      currency: 'SYP',
      generatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
      overview: {
        productCount: 0,
        orderCount: 0,
        customRequestCount: 0,
        requestsAwaitingReview: 0,
      },
      orders: {
        createdCount: 0,
        nonCancelledOrderValue: '0.00',
        byStatus: emptyOrderStatuses,
      },
      payments: {
        paidOrderCount: 0,
        successfulMockAttempts: 0,
        failedMockAttempts: 0,
        successfulPaymentAmount: '0.00',
        averagePaidOrderValue: null,
      },
      sales: {
        merchandiseSubtotal: '0.00',
        shippingFees: '0.00',
        catalogMerchandiseSales: '0.00',
        customMerchandiseSales: '0.00',
      },
      costs: {
        knownEstimatedCosts: '0.00',
        paidLineCount: 0,
        missingCostLineCount: 0,
        costCoveragePercent: 0,
        estimatedGrossProfit: null,
      },
      customRequests: { createdCount: 0, byStatus: emptyRequestStatuses },
      timeSeries: [bucket('2022-03-25')],
      topProducts: [],
      inventory: {
        inStockVariantCount: 0,
        totalStock: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
        missingCostCount: 0,
        lowStockDetails: [],
      },
    });

    const monthly = await getOverview(admin, {
      from: '2025-01-31',
      to: '2025-03-01',
      groupBy: 'month',
    });
    expect(monthly.body.timeSeries).toEqual([
      bucket('2025-01-01'),
      bucket('2025-02-01'),
      bucket('2025-03-01'),
    ]);
  });

  it('aggregates creation and paid cohorts independently across local midnight and month boundaries', async () => {
    const adminUser = await auth.seedUser(UserRole.ADMIN);
    const admin = await auth.signIn(adminUser);
    const customerUser = await auth.seedUser();
    const customer = await auth.signIn(customerUser);
    const catalogProduct = await product('Previous name');
    const hinge = await variant(catalogProduct.id);
    const pin = await variant(catalogProduct.id, {
      price: '2.05',
      stockQuantity: 8,
      unitCost: null,
    });
    await variant(catalogProduct.id, { stockQuantity: 0, unitCost: null });
    await variant(catalogProduct.id, {
      isActive: false,
      stockQuantity: 4,
      unitCost: null,
    });
    await variant(catalogProduct.id, {
      fulfillmentMode: 'MADE_TO_ORDER',
      stockQuantity: 0,
      estimatedProductionDays: 2,
      unitCost: null,
    });
    const draft = await product('Unpublished product', { isActive: false });
    await variant(draft.id, { stockQuantity: 3, unitCost: null });

    const justBeforeRange = '2025-01-30T20:59:59.999Z';
    const firstItem = { variantId: hinge.id, quantity: 1 };
    const oldOrder = await placeOrder(
      customer,
      [
        { ...firstItem, quantity: 2 },
        { variantId: pin.id, quantity: 3 },
      ],
      justBeforeRange,
    );
    await pay(customer, oldOrder, justBeforeRange, 'FAILURE');
    await pay(customer, oldOrder, startUtc, 'FAILURE');
    await pay(customer, oldOrder, '2025-01-31T20:59:59.999Z', 'FAILURE');
    await pay(customer, oldOrder, '2025-02-01T20:59:59.999Z');

    const requestRepository = dataSource.getRepository(CustomRequest);
    const requestFixture = {
      customerId: customerUser.id,
      type: 'FROM_IMAGE' as const,
      title: 'Custom part',
      description: 'Custom analytics fixture',
      quantity: 2,
    };
    const { id: requestId } = await requestRepository.save({
      ...requestFixture,
      status: 'QUOTED',
      createdAt: new Date(startUtc),
    });
    await requestRepository.save([
      {
        ...requestFixture,
        status: 'SUBMITTED',
        createdAt: new Date(justBeforeRange),
      },
      {
        ...requestFixture,
        status: 'SUBMITTED',
        createdAt: new Date(endUtcExclusive),
      },
      {
        ...requestFixture,
        status: 'UNDER_REVIEW',
        createdAt: new Date(justBeforeRange),
      },
      {
        ...requestFixture,
        status: 'SUBMITTED',
        createdAt: new Date('2025-02-02T00:00:00Z'),
      },
      {
        ...requestFixture,
        status: 'UNDER_REVIEW',
        createdAt: new Date('2025-02-02T00:00:00Z'),
      },
      {
        ...requestFixture,
        status: 'NEEDS_INFO',
        reviewNote: 'Need measurements',
        createdAt: new Date('2025-02-02T00:00:00Z'),
      },
      {
        ...requestFixture,
        status: 'REJECTED',
        rejectionReason: 'Unsupported material',
        createdAt: new Date('2025-02-02T00:00:00Z'),
      },
    ]);
    const quote = await dataSource.getRepository(Quote).save({
      requestId,
      adminId: adminUser.id,
      quantity: 2,
      material: 'PETG',
      unitPrice: '20.06',
      total: '40.12',
      estimatedCost: '14.11',
      estimatedDays: 3,
      status: 'ACCEPTED',
      createdAt: new Date(justBeforeRange),
      expiresAt: new Date('2025-02-06T21:00:00Z'),
    });
    const customOrder = await dataSource.getRepository(Order).save({
      customerId: customerUser.id,
      source: 'CUSTOM',
      shippingAddress,
      status: 'PENDING_PAYMENT',
      subtotal: '40.12',
      shippingFee: '4.75',
      total: '44.87',
      createdAt: new Date(startUtc),
    });
    await dataSource.getRepository(OrderItem).save({
      orderId: customOrder.id,
      quoteId: quote.id,
      titleSnapshot: requestFixture.title,
      quantity: quote.quantity,
      unitPrice: quote.unitPrice,
      lineTotal: quote.total,
      estimatedCost: quote.estimatedCost,
      fulfillmentMode: 'MADE_TO_ORDER',
    });
    await pay(customer, customOrder.id, startUtc);

    const februarySecond = '2025-02-01T21:00:00.000Z';
    const cancelled = await placeOrder(customer, [firstItem], februarySecond);
    await pay(customer, cancelled, '2025-02-02T18:00:00Z', 'FAILURE');
    await customer.agent
      .patch(`${ordersPath}/${cancelled}`)
      .set('X-CSRF-Token', customer.token)
      .send({ status: 'CANCELLED' })
      .expect(200);
    const laterPaid = await placeOrder(customer, [firstItem], februarySecond);
    await pay(customer, laterPaid, endUtcExclusive);
    await placeOrder(customer, [firstItem], endUtcExclusive);
    await dataSource
      .getRepository(Product)
      .update(catalogProduct.id, { title: 'Renamed part' });
    await dataSource
      .getRepository(ProductVariant)
      .update(hinge.id, { unitCost: '9.99' });

    const { body } = await getOverview(admin);
    expect(body.range).toEqual({
      ...range,
      groupBy: 'day',
      lowStockThreshold: 5,
      timeZone: 'Asia/Damascus',
      startUtc,
      endUtcExclusive,
    });
    expect(body.overview).toEqual({
      productCount: 2,
      orderCount: 5,
      customRequestCount: 8,
      requestsAwaitingReview: 5,
    });
    expect(body.orders).toEqual({
      createdCount: 3,
      nonCancelledOrderValue: '61.97',
      byStatus: { ...emptyOrderStatuses, CONFIRMED: 2, CANCELLED: 1 },
    });
    expect(body.payments).toEqual({
      paidOrderCount: 2,
      successfulMockAttempts: 2,
      failedMockAttempts: 3,
      successfulPaymentAmount: '80.47',
      averagePaidOrderValue: '40.24',
    });
    expect(body.sales).toEqual({
      merchandiseSubtotal: '70.97',
      shippingFees: '9.50',
      catalogMerchandiseSales: '30.85',
      customMerchandiseSales: '40.12',
    });
    expect(body.costs).toEqual({
      knownEstimatedCosts: '15.11',
      paidLineCount: 3,
      missingCostLineCount: 1,
      costCoveragePercent: 66.67,
      estimatedGrossProfit: null,
    });
    expect(body.customRequests).toEqual({
      createdCount: 5,
      byStatus: {
        SUBMITTED: 1,
        UNDER_REVIEW: 1,
        NEEDS_INFO: 1,
        REJECTED: 1,
        QUOTED: 1,
      },
    });
    expect(body.timeSeries).toEqual([
      bucket('2025-01-31', 1, '44.87', 1, '40.12', '44.87'),
      bucket('2025-02-01', 0, '0.00', 1, '30.85', '35.60'),
      bucket('2025-02-02', 2, '17.10'),
      bucket('2025-02-03'),
    ]);
    expect(body.topProducts).toEqual([
      {
        productId: catalogProduct.id,
        title: 'Renamed part',
        unitsSold: 5,
        merchandiseSales: '30.85',
      },
    ]);
    expect(body.inventory).toEqual({
      inStockVariantCount: 3,
      totalStock: 7,
      lowStockCount: 2,
      outOfStockCount: 1,
      missingCostCount: 2,
      lowStockDetails: [
        {
          variantId: hinge.id,
          sku: hinge.sku,
          productId: catalogProduct.id,
          productTitle: 'Renamed part',
          stockQuantity: 2,
          missingCost: false,
        },
        {
          variantId: pin.id,
          sku: pin.sku,
          productId: catalogProduct.id,
          productTitle: 'Renamed part',
          stockQuantity: 5,
          missingCost: true,
        },
      ],
    });

    const monthly = await getOverview(admin, {
      groupBy: 'month',
      lowStockThreshold: 0,
    });
    expect(monthly.body.timeSeries).toEqual([
      bucket('2025-01-01', 1, '44.87', 1, '40.12', '44.87'),
      bucket('2025-02-01', 2, '17.10', 1, '30.85', '35.60'),
    ]);
    const failedOnly = await getOverview(admin, {
      from: '2025-02-02',
      to: '2025-02-02',
    });
    expect(failedOnly.body.payments).toEqual({
      paidOrderCount: 0,
      successfulMockAttempts: 0,
      failedMockAttempts: 1,
      successfulPaymentAmount: '0.00',
      averagePaidOrderValue: null,
    });
    expect(monthly.body.inventory).toMatchObject({
      lowStockCount: 0,
      outOfStockCount: 1,
      lowStockDetails: [],
    });
    const completeCosts = await getOverview(admin, { to: from });
    expect(completeCosts.body.costs).toEqual({
      knownEstimatedCosts: '14.11',
      paidLineCount: 1,
      missingCostLineCount: 0,
      costCoveragePercent: 100,
      estimatedGrossProfit: '26.01',
    });
  });

  it('bounds rankings and low-stock details with deterministic ties and recognizes zero costs', async () => {
    const admin = await signInAdmin();
    const customer = await auth.signIn(await auth.seedUser());
    const products = await Promise.all(
      Array.from({ length: 7 }, (_, index) =>
        product('Same name', {
          id: `1a5d97cc-4533-4f4a-a4e9-${String(index).padStart(12, '0')}`,
        }),
      ),
    );
    const variants = await Promise.all(
      products.map((entry, index) =>
        variant(entry.id, {
          price: index === 6 ? '5.00' : '10.00',
          unitCost: '0.00',
        }),
      ),
    );
    const extraVariants = await Promise.all(
      Array.from({ length: 22 }, (_, index) =>
        variant(products[0].id, {
          stockQuantity: index % 2 === 0 ? 1 : 2,
        }),
      ),
    );
    const orderId = await placeOrder(
      customer,
      variants.map((entry, index) => ({
        variantId: entry.id,
        quantity: index === 6 ? 2 : 1,
      })),
      startUtc,
    );
    await pay(customer, orderId, startUtc);
    const { body } = await getOverview(admin);
    expect(body.topProducts).toEqual(
      [6, 0, 1, 2, 3].map((index) => ({
        productId: products[index].id,
        title: products[index].title,
        unitsSold: index === 6 ? 2 : 1,
        merchandiseSales: '10.00',
      })),
    );
    expect(body.inventory).toMatchObject({
      inStockVariantCount: 29,
      totalStock: 60,
      lowStockCount: 29,
      outOfStockCount: 0,
    });
    const expectedStockIds = extraVariants
      .sort(
        (a, b) => a.stockQuantity - b.stockQuantity || a.id.localeCompare(b.id),
      )
      .slice(0, 20)
      .map((entry) => entry.id);
    expect(body.inventory.lowStockDetails).toHaveLength(20);
    expect(
      body.inventory.lowStockDetails.map(
        (entry: { variantId: string }) => entry.variantId,
      ),
    ).toEqual(expectedStockIds);
    expect(body.costs).toEqual({
      knownEstimatedCosts: '0.00',
      paidLineCount: 7,
      missingCostLineCount: 0,
      costCoveragePercent: 100,
      estimatedGrossProfit: '70.00',
    });
  });
});
