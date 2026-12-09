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
import { ConfigService } from '@nestjs/config';
import { NotificationEmailOutbox } from '../src/notifications/notification-email-outbox.entity.js';
import { NotificationWriter } from '../src/notifications/notification-writer.js';
import { QuoteExpirySweep } from '../src/quotes/quote-expiry.sweep.js';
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
  let sweep: QuoteExpirySweep;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'print-it-custom-e2e-'));
    harness = createPostgresHarness({
      attachmentDirectory: directory,
      mockPayments: true,
      orderNotificationsRedisPort: 1, // Enable outbox writes without running an email worker.
    });
    const app = await harness.start();
    dataSource = app.get(DataSource);
    sweep = app.get(QuoteExpirySweep);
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
    await expect(
      notifications.countBy({ orderId, type: 'ORDER_STATUS_CHANGED' }),
    ).resolves.toBe(0);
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

  it('keeps new review cycles and scopes every inbox operation to its owner and view', async () => {
    const owner = await auth.signIn(await auth.seedUser());
    const other = await auth.signIn(await auth.seedUser());
    const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const { id } = await submit(owner);
    const needsInfo = () =>
      admin.agent
        .patch(`${adminRequestsPath}/${id}`)
        .set('X-CSRF-Token', admin.token)
        .send({ status: 'NEEDS_INFO', reviewNote: 'Send dimensions' });

    await review(admin, id).expect(200);
    await needsInfo().expect(200);
    await needsInfo().expect(409);
    await owner.agent
      .patch(`${requestsPath}/${id}`)
      .set('X-CSRF-Token', owner.token)
      .field('title', title)
      .field('status', 'SUBMITTED')
      .expect(200);
    await review(admin, id).expect(200);
    await needsInfo().expect(200);
    await owner.agent
      .patch(`${requestsPath}/${id}`)
      .set('X-CSRF-Token', owner.token)
      .field('title', title)
      .field('status', 'SUBMITTED')
      .expect(200);
    await review(admin, id).expect(200);
    await admin.agent
      .patch(`${adminRequestsPath}/${id}`)
      .set('X-CSRF-Token', admin.token)
      .send({ status: 'REJECTED', rejectionReason: 'Cannot manufacture' })
      .expect(200);

    const notices = dataSource.getRepository(Notification);
    expect(
      await notices.countBy({
        customRequestId: id,
        type: 'REQUEST_NEEDS_INFO',
      }),
    ).toBe(2);
    expect(
      await notices.countBy({
        customRequestId: id,
        type: 'REQUEST_UNDER_REVIEW',
      }),
    ).toBe(3);
    const rejection = await notices.findOneByOrFail({
      customRequestId: id,
      type: 'REQUEST_REJECTED',
    });
    const path = '/api/v1/notifications';
    await owner.agent
      .get(path)
      .expect(200, { data: [], pagination: { page: 1, limit: 20, total: 0 } });
    await owner.agent.get(`${path}/unread-count`).expect(200, { count: 0 });
    await owner.agent
      .get(`${path}/unread-count?scope=all`)
      .expect(200, { count: 9 });
    await owner.agent.get(`${path}?scope=all&scope=all`).expect(400);
    await owner.agent
      .patch(`${path}/read-all`)
      .set('X-CSRF-Token', owner.token)
      .expect(200, { updatedCount: 0 });
    await owner.agent
      .patch(`${path}/${rejection.id}/read`)
      .set('X-CSRF-Token', owner.token)
      .expect(404);
    await other.agent
      .patch(`${path}/${rejection.id}/read?scope=all`)
      .set('X-CSRF-Token', other.token)
      .expect(404);
    await owner.agent
      .patch(`${path}/${rejection.id}/read?scope=all`)
      .expect(403);
    const { body } = await owner.agent
      .patch(`${path}/${rejection.id}/read?scope=all`)
      .set('X-CSRF-Token', owner.token)
      .expect(200);
    expect(body).toMatchObject({
      type: 'REQUEST_REJECTED',
      customRequestId: id,
      orderId: null,
      quoteId: null,
      readAt: expect.any(String),
    });
    await owner.agent
      .patch(`${path}/read-all?scope=all`)
      .set('X-CSRF-Token', owner.token)
      .expect(200, { updatedCount: 8 });
    await owner.agent
      .get(`${path}/unread-count?scope=all`)
      .expect(200, { count: 0 });
    const emitted = await dataSource
      .getRepository(NotificationEmailOutbox)
      .find({
        relations: { notification: true },
      });
    expect(emitted.map(({ notification }) => notification.type).sort()).toEqual(
      ['REQUEST_NEEDS_INFO', 'REQUEST_NEEDS_INFO', 'REQUEST_REJECTED'],
    );
  });

  it('resumes repeated review cycles and serializes admin resume with customer resubmission', async () => {
    const customer = await auth.seedUser();
    const owner = await auth.signIn(customer);
    const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const { id } = await submit(owner);
    const requests = dataSource.getRepository(CustomRequest);
    const notices = dataSource.getRepository(Notification);
    const needsInfo = () =>
      admin.agent
        .patch(`${adminRequestsPath}/${id}`)
        .set('X-CSRF-Token', admin.token)
        .send({ status: 'NEEDS_INFO', reviewNote: 'Send dimensions' })
        .expect(200);

    await review(admin, id).expect(200);
    await needsInfo();
    await admin.agent
      .patch(`${adminRequestsPath}/${id}`)
      .set('X-CSRF-Token', admin.token)
      .send({ status: 'UNDER_REVIEW', title: 'Forbidden admin edit' })
      .expect(400);
    await review(admin, id)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({
          status: 'UNDER_REVIEW',
          title,
          reviewNote: null,
        }),
      );
    await review(admin, id).expect(409);

    const editedTitle = 'Customer resubmission';
    for (const customerFirst of [false, true]) {
      await needsInfo();
      const resume = review(admin, id);
      const resubmit = owner.agent
        .patch(`${requestsPath}/${id}`)
        .set('X-CSRF-Token', owner.token)
        .field('title', editedTitle)
        .field('status', 'SUBMITTED');
      const results = await raceWhileLocked(
        dataSource,
        (runner) =>
          runner.query(
            'SELECT id FROM custom_requests WHERE id = $1 FOR UPDATE',
            [id],
          ),
        customerFirst ? [resubmit, resume] : [resume, resubmit],
        { queueInOrder: true },
      );
      expect(results.map(({ status }) => status)).toEqual(
        customerFirst ? [200, 200] : [200, 409],
      );
      expect(await requests.findOneByOrFail({ id })).toMatchObject({
        status: 'UNDER_REVIEW',
        reviewCycle: customerFirst ? 3 : 2,
        title: customerFirst ? editedTitle : title,
        reviewNote: null,
      });
    }
    expect(
      (
        await notices.find({
          where: { customRequestId: id, type: 'REQUEST_UNDER_REVIEW' },
          order: { eventKey: 'ASC' },
        })
      ).map(({ eventKey }) => eventKey),
    ).toEqual(
      [0, 1, 2, 3].map((cycle) => `REQUEST_UNDER_REVIEW:${id}:${cycle}`),
    );
    expect(
      await notices.countBy({
        customRequestId: id,
        type: 'REQUEST_RESUBMITTED',
      }),
    ).toBe(1);
    const outbox = await dataSource
      .getRepository(NotificationEmailOutbox)
      .find({
        relations: { notification: true },
      });
    expect(outbox.map(({ notification }) => notification.type)).toEqual([
      'REQUEST_NEEDS_INFO',
      'REQUEST_NEEDS_INFO',
      'REQUEST_NEEDS_INFO',
    ]);

    const {
      body: { id: quotedId },
    } = await issue(admin, id).expect(201);
    expect(quotedId).toBeDefined();
    await review(admin, id).expect(409);
  });

  it('expires a quote once across competing sweeps and decisions, without historical notifications', async () => {
    const owner = await auth.signIn(await auth.seedUser());
    const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));
    const cutoff = new Date(Date.now() - 10_000);
    const expired = await issueQuote(owner, admin);
    const historical = await issueQuote(owner, admin);
    const declined = await issueQuote(owner, admin);
    const quotes = dataSource.getRepository(Quote);
    const createdAt = new Date(Date.now() - 120_000);
    await quotes.update(expired, {
      createdAt,
      expiresAt: new Date(Date.now() - 1_000),
    });
    await quotes.update(historical, {
      createdAt,
      expiresAt: new Date(Date.now() - 60_000),
    });
    await owner.agent
      .patch(`${quotesPath}/${declined}`)
      .set('X-CSRF-Token', owner.token)
      .send({ status: 'DECLINED' })
      .expect(200);

    const locker = dataSource.createQueryRunner();
    await locker.startTransaction();
    try {
      await locker.query('SELECT id FROM quotes WHERE id = $1 FOR UPDATE', [
        expired,
      ]);
      await sweep.runBatch(cutoff);
      expect(await quotes.findOneByOrFail({ id: expired })).toMatchObject({
        status: 'SENT',
      });
      await locker.rollbackTransaction();
    } finally {
      await locker.release();
    }

    await Promise.all([
      sweep.runBatch(cutoff),
      sweep.runBatch(cutoff),
      accept(owner, expired).expect(409),
    ]);
    expect(await quotes.findOneByOrFail({ id: expired })).toMatchObject({
      status: 'EXPIRED',
    });
    expect(await quotes.findOneByOrFail({ id: historical })).toMatchObject({
      status: 'SENT',
    });
    const notifications = dataSource.getRepository(Notification);
    const row = await notifications.findOneByOrFail({
      quoteId: expired,
      type: 'QUOTE_EXPIRED',
    });
    expect(
      await notifications.countBy({ quoteId: expired, type: 'QUOTE_EXPIRED' }),
    ).toBe(1);
    expect(
      await notifications.countBy({
        quoteId: historical,
        type: 'QUOTE_EXPIRED',
      }),
    ).toBe(0);
    expect(
      await notifications.countBy({
        quoteId: declined,
        type: 'QUOTE_DECLINED',
      }),
    ).toBe(1);
    const { body } = await owner.agent
      .get('/api/v1/notifications?scope=all')
      .expect(200);
    expect(body.data).toContainEqual(
      expect.objectContaining({
        id: row.id,
        customRequestId: row.customRequestId,
        quoteId: expired,
        orderId: null,
      }),
    );
  });

  it('deduplicates email rows and rolls back the workflow on outbox failure', async () => {
    const user = await auth.seedUser();
    const owner = await auth.signIn(user);
    const adminUser = await auth.seedUser(UserRole.ADMIN);
    const admin = await auth.signIn(adminUser);
    const writer = new NotificationWriter(
      new ConfigService({
        NODE_ENV: 'test',
        RENDER: '',
        DB_HOST: '127.0.0.1',
        ORDER_NOTIFICATIONS_ENABLED: 'true',
        ORDER_NOTIFICATIONS_REDIS_HOST: '127.0.0.1',
        ORDER_NOTIFICATIONS_REDIS_PORT: '56389',
      }),
    );
    const { id } = await submit(owner);
    await review(admin, id).expect(200);
    const event = {
      type: 'REQUEST_NEEDS_INFO',
      recipientId: user.id,
      customRequestId: id,
      reviewCycle: 0,
    } as const;
    await dataSource.transaction(async (manager) => {
      await writer.write(manager, event);
      await writer.write(manager, event);
    });
    const outbox = dataSource.getRepository(NotificationEmailOutbox);
    expect(await outbox.count()).toBe(1);
    await dataSource.query(
      'ALTER TABLE notification_email_outbox ADD CONSTRAINT e2e_reject_outbox CHECK (false) NOT VALID',
    );
    try {
      await expect(
        dataSource.transaction(async (manager) => {
          await manager.update(CustomRequest, id, {
            status: 'NEEDS_INFO',
            reviewNote: 'Send dimensions',
          });
          await writer.write(manager, { ...event, reviewCycle: 1 });
        }),
      ).rejects.toMatchObject({
        driverError: { constraint: 'e2e_reject_outbox' },
      });
    } finally {
      await dataSource.query(
        'ALTER TABLE notification_email_outbox DROP CONSTRAINT e2e_reject_outbox',
      );
    }
    expect(
      await dataSource.getRepository(CustomRequest).findOneByOrFail({ id }),
    ).toMatchObject({ status: 'UNDER_REVIEW' });
    expect(
      await dataSource
        .getRepository(Notification)
        .countBy({ customRequestId: id, type: 'REQUEST_NEEDS_INFO' }),
    ).toBe(1);
    const { body: quote } = await issue(admin, id).expect(201);
    await dataSource.transaction(async (manager) => {
      await writer.write(manager, { ...event, reviewCycle: 1 });
      await writer.write(manager, {
        type: 'QUOTE_ISSUED',
        recipientId: user.id,
        customRequestId: id,
        quoteId: quote.id,
      });
    });
    const dispatched = await outbox.find({ relations: { notification: true } });
    expect(
      dispatched.map(({ notification }) => notification.type).sort(),
    ).toEqual(['QUOTE_ISSUED', 'REQUEST_NEEDS_INFO', 'REQUEST_NEEDS_INFO']);
    const hosted = new NotificationWriter(
      new ConfigService({
        NODE_ENV: 'test',
        RENDER: 'true',
        DB_HOST: '127.0.0.1',
        ORDER_NOTIFICATIONS_ENABLED: 'true',
        ORDER_NOTIFICATIONS_REDIS_HOST: '127.0.0.1',
        ORDER_NOTIFICATIONS_REDIS_PORT: '1',
      }),
    );
    await dataSource.transaction((manager) =>
      hosted.write(manager, { ...event, reviewCycle: 2 }),
    );
    expect(await outbox.count()).toBe(3);
    expect(
      await dataSource
        .getRepository(Notification)
        .countBy({ customRequestId: id, type: 'REQUEST_NEEDS_INFO' }),
    ).toBe(3);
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
