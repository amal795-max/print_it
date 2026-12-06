import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { CustomRequest } from '../src/custom-requests/custom-request.entity.js';
import { RequestAttachment } from '../src/custom-requests/request-attachment.entity.js';
import { Notification } from '../src/notifications/notification.entity.js';
import { OrderItem } from '../src/orders/order-item.entity.js';
import { Order } from '../src/orders/order.entity.js';
import { PaymentAttempt } from '../src/payments/payment-attempt.entity.js';
import { ProductVariant } from '../src/product-variants/product-variant.entity.js';
import { Product } from '../src/products/entities/product.entity.js';
import { Quote } from '../src/quotes/quote.entity.js';
import {
  createAuthFixtures,
  createPostgresHarness,
  fixtureShippingAddress,
  raceWhileLocked,
} from './support/postgres-harness.js';

const requestsPath = '/api/v1/custom-requests';
const adminRequestsPath = '/api/v1/admin/custom-requests';
const quotesPath = '/api/v1/quotes';
const orderPath = (id: string) => `/api/v1/orders/${id}`;
const title = 'Replacement gear';
const quoteInput = {
  quantity: 2,
  material: 'PETG',
  unitPrice: '12.35',
  estimatedProductionDays: 5,
  estimatedCost: '3.50',
};
const pricing = {
  subtotal: '24.70',
  shippingFee: '4.75',
  total: '29.45',
  currency: 'SYP',
};

type Actor = Awaited<
  ReturnType<Awaited<ReturnType<typeof createAuthFixtures>>['signIn']>
>;
type SubmittedRequest = {
  id: string;
  status: string;
  attachments: { id: string; contentUrl: string }[];
};

describe('Custom manufacturing with migrated PostgreSQL', () => {
  let directory: string;
  let harness: ReturnType<typeof createPostgresHarness> | undefined;
  let dataSource: DataSource;
  let auth: Awaited<ReturnType<typeof createAuthFixtures>>;
  let photo: Buffer;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'print-it-custom-e2e-'));
    harness = createPostgresHarness({
      attachmentDirectory: directory,
      mockPayments: true,
    });
    const app = await harness.start();
    dataSource = app.get(DataSource);
    auth = await createAuthFixtures(app);
    photo = await sharp({
      create: { width: 32, height: 32, channels: 3, background: '#5C8867' },
    })
      .png()
      .toBuffer();
  }, 45_000);

  afterEach(async () => {
    try {
      await harness?.stop();
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
    }
  });

  async function submit(owner: Actor) {
    const { body } = await owner.agent
      .post(requestsPath)
      .set('X-CSRF-Token', owner.token)
      .field('type', 'BROKEN_PART')
      .field('title', title)
      .field('description', 'The original gear cracked at the hub.')
      .field('quantity', '2')
      .attach('photos', photo, {
        filename: 'gear.png',
        contentType: 'image/png',
      })
      .expect(201);
    return body as SubmittedRequest;
  }

  function review(admin: Actor, requestId: string) {
    return admin.agent
      .patch(`${adminRequestsPath}/${requestId}`)
      .set('X-CSRF-Token', admin.token)
      .send({ status: 'UNDER_REVIEW' });
  }

  function issue(admin: Actor, requestId: string) {
    return admin.agent
      .post(`${adminRequestsPath}/${requestId}/quotes`)
      .set('X-CSRF-Token', admin.token)
      .send(quoteInput);
  }

  function accept(
    owner: Actor,
    quoteId: string,
    expectedShippingFee = pricing.shippingFee,
  ) {
    return owner.agent
      .patch(`${quotesPath}/${quoteId}`)
      .set('X-CSRF-Token', owner.token)
      .send({
        status: 'ACCEPTED',
        shippingAddress: fixtureShippingAddress,
        expectedShippingFee,
      });
  }

  async function issueQuote(owner: Actor, admin: Actor) {
    const { id } = await submit(owner);
    await review(admin, id).expect(200);
    const { body } = await issue(admin, id).expect(201);
    return body.id as string;
  }

  it('fulfills a private custom order from photo upload through delivery without consuming catalog stock', async () => {
    const user = await auth.seedUser();
    const owner = await auth.signIn(user);
    const other = await auth.signIn(await auth.seedUser());
    const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const product = await dataSource.getRepository(Product).save({
      title: 'Catalog stock fixture',
      description: 'Unrelated replacement gear',
      isActive: true,
    });
    const variants = dataSource.getRepository(ProductVariant);
    const variant = await variants.save({
      productId: product.id,
      sku: randomUUID(),
      material: 'PETG',
      color: 'Black',
      price: '12.35',
      stockQuantity: 3,
      fulfillmentMode: 'IN_STOCK',
      isActive: true,
    });

    const submitted = await submit(owner);
    expect(submitted.status).toBe('SUBMITTED');
    expect(submitted.attachments).toHaveLength(1);
    const [image] = submitted.attachments;
    await expect(
      dataSource
        .getRepository(CustomRequest)
        .findOneByOrFail({ id: submitted.id }),
    ).resolves.toMatchObject({
      customerId: user.id,
      status: 'SUBMITTED',
      quantity: 2,
    });
    const attachments = await dataSource
      .getRepository(RequestAttachment)
      .findBy({ requestId: submitted.id });
    expect(attachments).toMatchObject([
      { id: image.id, mimeType: 'image/png', originalFilename: 'gear.png' },
    ]);
    await expect(readdir(directory)).resolves.toContain(
      attachments[0].storageKey,
    );
    const download = await owner.agent
      .get(image.contentUrl)
      .expect(200)
      .expect('Content-Type', 'image/png');
    expect(download.body).toEqual(photo);
    await other.agent.get(`${requestsPath}/${submitted.id}`).expect(404);
    await other.agent.get(image.contentUrl).expect(404);

    const { body: reviewed } = await review(admin, submitted.id).expect(200);
    expect(reviewed.status).toBe('UNDER_REVIEW');
    const requests = dataSource.getRepository(CustomRequest);
    await expect(
      requests.findOneByOrFail({ id: submitted.id }),
    ).resolves.toMatchObject({ status: 'UNDER_REVIEW' });
    const { body: issued } = await issue(admin, submitted.id).expect(201);
    const quoteId: string = issued.id;
    await expect(
      requests.findOneByOrFail({ id: submitted.id }),
    ).resolves.toMatchObject({ status: 'QUOTED' });
    const quotePath = `${quotesPath}/${quoteId}`;
    const { body: quote } = await owner.agent.get(quotePath).expect(200);
    expect(quote).toMatchObject({
      id: quoteId,
      customRequestId: submitted.id,
      total: '24.70',
      status: 'SENT',
    });
    expect(quote).not.toHaveProperty('estimatedCost');
    await other.agent.get(quotePath).expect(404);
    await other.agent.get(`${quotePath}/shipping-preview`).expect(404);
    await accept(other, quoteId).expect(404);
    const { body: preview } = await owner.agent
      .get(`${quotePath}/shipping-preview`)
      .expect(200, pricing);

    const { body: accepted } = await accept(
      owner,
      quoteId,
      preview.shippingFee,
    ).expect(200);
    const orderId: string = accepted.order.id;
    expect(accepted.quote).toMatchObject({ id: quoteId, status: 'ACCEPTED' });
    const orders = dataSource.getRepository(Order);
    await expect(orders.findBy({ customerId: user.id })).resolves.toMatchObject(
      [
        {
          id: orderId,
          source: 'CUSTOM',
          status: 'PENDING_PAYMENT',
          shippingAddress: fixtureShippingAddress,
          ...pricing,
        },
      ],
    );
    await expect(
      dataSource.getRepository(OrderItem).findBy({ quoteId }),
    ).resolves.toMatchObject([
      {
        orderId,
        productVariantId: null,
        titleSnapshot: title,
        materialSnapshot: 'PETG',
        unitPrice: '12.35',
        quantity: 2,
        lineTotal: '24.70',
        fulfillmentMode: 'MADE_TO_ORDER',
      },
    ]);
    await expect(
      dataSource.getRepository(OrderItem).countBy({ orderId }),
    ).resolves.toBe(1);
    await other.agent.get(orderPath(orderId)).expect(404);

    const { body: paid } = await owner.agent
      .post(`${orderPath(orderId)}/payment-attempts`)
      .set('X-CSRF-Token', owner.token)
      .set('Idempotency-Key', randomUUID())
      .send({ testScenario: 'SUCCESS' })
      .expect(201);
    expect(paid.order).toMatchObject({ id: orderId, status: 'CONFIRMED' });
    await expect(
      dataSource.getRepository(PaymentAttempt).findBy({ orderId }),
    ).resolves.toMatchObject([
      {
        id: paid.attempt.id,
        status: 'SUCCEEDED',
        amount: pricing.total,
        currency: 'SYP',
      },
    ]);
    await expect(
      orders.findOneByOrFail({ id: orderId }),
    ).resolves.toMatchObject({ status: 'CONFIRMED' });
    await expect(
      variants.findOneByOrFail({ id: variant.id }),
    ).resolves.toMatchObject({ stockQuantity: 3 });

    const advance = (status: string) =>
      admin.agent
        .patch(`/api/v1/admin/orders/${orderId}`)
        .set('X-CSRF-Token', admin.token)
        .send({ status });
    const { body: invalid } = await advance('READY_FOR_DELIVERY').expect(409);
    expect(invalid.error.code).toBe('INVALID_STATE');
    const notifications = dataSource.getRepository(Notification);
    await expect(notifications.countBy({ orderId })).resolves.toBe(0);
    const fulfillmentStatuses = [
      'IN_PROGRESS',
      'READY_FOR_DELIVERY',
      'SHIPPED',
      'DELIVERED',
    ];
    for (const status of fulfillmentStatuses) {
      const { body } = await advance(status).expect(200);
      expect(body).toMatchObject({ id: orderId, status });
    }
    await expect(notifications.findBy({ orderId })).resolves.toEqual(
      expect.arrayContaining(
        fulfillmentStatuses.map((orderStatus) =>
          expect.objectContaining({
            recipientId: user.id,
            orderStatus,
            readAt: null,
          }),
        ),
      ),
    );
    await owner.agent
      .get('/api/v1/notifications/unread-count')
      .expect(200, { count: 4 });
    await expect(
      orders.findOneByOrFail({ id: orderId }),
    ).resolves.toMatchObject({ status: 'DELIVERED' });
    await expect(
      dataSource.getRepository(Quote).findOneByOrFail({ id: quoteId }),
    ).resolves.toMatchObject({ status: 'ACCEPTED' });
  });

  it('persists exactly one quote when two Admins issue concurrently', async () => {
    const owner = await auth.signIn(await auth.seedUser());
    const first = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const second = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const { id: requestId } = await submit(owner);
    await review(first, requestId).expect(200);

    const [created, rejected] = (
      await raceWhileLocked(
        dataSource,
        (locker) =>
          locker.manager.findOneOrFail(CustomRequest, {
            where: { id: requestId },
            lock: { mode: 'pessimistic_write' },
          }),
        [issue(first, requestId), issue(second, requestId)],
      )
    ).sort((a, b) => a.status - b.status);
    expect([created.status, rejected.status]).toEqual([201, 409]);
    expect(rejected.body.error.code).toBe('INVALID_STATE');
    await expect(
      dataSource.getRepository(Quote).findBy({ requestId }),
    ).resolves.toMatchObject([
      { id: created.body.id, status: 'SENT', total: pricing.subtotal },
    ]);
    await expect(
      dataSource
        .getRepository(CustomRequest)
        .findOneByOrFail({ id: requestId }),
    ).resolves.toMatchObject({ status: 'QUOTED' });
  });

  it('returns the same order and item to concurrent accepting sessions', async () => {
    const user = await auth.seedUser();
    const first = await auth.signIn(user);
    const second = await auth.signIn(user);
    const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const quoteId = await issueQuote(first, admin);

    const [accepted, replay] = await raceWhileLocked(
      dataSource,
      (locker) =>
        locker.manager.findOneOrFail(Quote, {
          where: { id: quoteId },
          lock: { mode: 'pessimistic_write' },
        }),
      [accept(first, quoteId), accept(second, quoteId)],
    );
    expect([accepted.status, replay.status]).toEqual([200, 200]);
    expect(replay.body).toEqual(accepted.body);
    const orderId: string = accepted.body.order.id;
    await expect(
      dataSource.getRepository(Order).findBy({ customerId: user.id }),
    ).resolves.toMatchObject([
      { id: orderId, status: 'PENDING_PAYMENT', source: 'CUSTOM', ...pricing },
    ]);
    await expect(
      dataSource.getRepository(OrderItem).findBy({ quoteId }),
    ).resolves.toMatchObject([
      { id: accepted.body.order.items[0].id, orderId, quantity: 2 },
    ]);
    await expect(
      dataSource.getRepository(OrderItem).countBy({ orderId }),
    ).resolves.toBe(1);
    await expect(
      dataSource.getRepository(Quote).findOneByOrFail({ id: quoteId }),
    ).resolves.toMatchObject({ status: 'ACCEPTED' });
  });

  it.each(['EXPIRED', 'DECLINED'] as const)(
    'rejects acceptance of a %s quote without creating an order',
    async (status) => {
      const user = await auth.seedUser();
      const owner = await auth.signIn(user);
      const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
      const quoteId = await issueQuote(owner, admin);
      const quotes = dataSource.getRepository(Quote);
      const path = `${quotesPath}/${quoteId}`;
      if (status === 'EXPIRED') {
        await quotes.update(quoteId, {
          createdAt: new Date('2000-01-01T00:00:00Z'),
          expiresAt: new Date('2000-01-08T00:00:00Z'),
        });
      } else {
        const { body } = await owner.agent
          .patch(path)
          .set('X-CSRF-Token', owner.token)
          .send({ status: 'DECLINED' })
          .expect(200);
        expect(body.order).toBeNull();
      }
      const { body: quote } = await owner.agent.get(path).expect(200);
      expect(quote.status).toBe(status);
      const { body: conflict } = await accept(owner, quoteId).expect(409);
      expect(conflict.error.code).toBe('INVALID_STATE');
      await expect(
        quotes.findOneByOrFail({ id: quoteId }),
      ).resolves.toMatchObject({
        status: status === 'EXPIRED' ? 'SENT' : 'DECLINED',
      });
      await expect(
        dataSource.getRepository(Order).countBy({ customerId: user.id }),
      ).resolves.toBe(0);
      await expect(
        dataSource.getRepository(OrderItem).countBy({ quoteId }),
      ).resolves.toBe(0);
    },
  );

  it('rolls back the quote acceptance when the shipping fee is stale', async () => {
    const user = await auth.seedUser();
    const owner = await auth.signIn(user);
    const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const quoteId = await issueQuote(owner, admin);
    const { body: conflict } = await accept(owner, quoteId, '4.74').expect(409);
    expect(conflict.error.code).toBe('SHIPPING_PRICE_CHANGED');
    const quotes = dataSource.getRepository(Quote);
    const orders = dataSource.getRepository(Order);
    await expect(
      quotes.findOneByOrFail({ id: quoteId }),
    ).resolves.toMatchObject({ status: 'SENT' });
    await expect(orders.countBy({ customerId: user.id })).resolves.toBe(0);
    await expect(
      dataSource.getRepository(OrderItem).countBy({ quoteId }),
    ).resolves.toBe(0);

    const { body } = await accept(owner, quoteId).expect(200);
    await expect(
      quotes.findOneByOrFail({ id: quoteId }),
    ).resolves.toMatchObject({ status: 'ACCEPTED' });
    await expect(orders.findBy({ customerId: user.id })).resolves.toMatchObject(
      [{ id: body.order.id, ...pricing }],
    );
  });
});
