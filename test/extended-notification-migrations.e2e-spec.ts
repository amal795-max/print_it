import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { DataSource } from 'typeorm';
import { expect, it } from 'vitest';
import {
  fixtureShippingAddress,
  createAuthFixtures,
  createPostgresHarness,
} from './support/postgres-harness.js';
import { ExtendNotifications1795824008000 } from '../src/database/migrations/1795824008000-ExtendNotifications.js';
import { CreateNotificationEmailOutbox1795824009000 } from '../src/database/migrations/1795824009000-CreateNotificationEmailOutbox.js';
import { Order } from '../src/orders/order.entity.js';
import { Notification } from '../src/notifications/notification.entity.js';

it('upgrades a populated legacy inbox without changing existing records or adding outbox rows', async () => {
  const harness = createPostgresHarness();
  try {
    const app = await harness.start();
    const database = app.get(DataSource);
    const auth = await createAuthFixtures(app);
    const user = await auth.seedUser();
    const owner = await auth.signIn(user);
    const order = await database.getRepository(Order).save({
      customerId: user.id,
      source: 'CATALOG',
      status: 'SHIPPED',
      shippingAddress: fixtureShippingAddress,
      subtotal: '25.00',
      shippingFee: '4.75',
      total: '29.75',
      currency: 'SYP',
      idempotencyKey: randomUUID(),
    });
    const id = randomUUID();
    const createdAt = '2026-01-01T10:00:00.000Z';
    const readAt = '2026-01-01T11:00:00.000Z';
    const notifications = new ExtendNotifications1795824008000();
    const outbox = new CreateNotificationEmailOutbox1795824009000();
    const runner = database.createQueryRunner();
    await runner.startTransaction();
    try {
      await outbox.down(runner);
      await notifications.down(runner);
      await runner.query(
        `INSERT INTO notifications (id, recipient_id, order_id, type, order_status, title, message, created_at, read_at)
         VALUES ($1, $2, $3, 'ORDER_STATUS_CHANGED', 'SHIPPED', 'عنوان', 'رسالة', $4, $5)`,
        [id, user.id, order.id, createdAt, readAt],
      );
      await notifications.up(runner);
      await outbox.up(runner);
      await runner.commitTransaction();
    } finally {
      if (runner.isTransactionActive) await runner.rollbackTransaction();
      await runner.release();
    }

    const legacy = {
      id,
      orderId: order.id,
      type: 'ORDER_STATUS_CHANGED',
      title: 'عنوان',
      message: 'رسالة',
      createdAt,
      readAt,
    };
    const path = '/api/v1/notifications';
    await owner.agent.get(path).expect(200, {
      data: [legacy],
      pagination: { page: 1, limit: 20, total: 1 },
    });
    const { body } = await owner.agent.get(`${path}?scope=all`).expect(200);
    expect(body.data).toEqual([
      {
        ...legacy,
        quoteId: null,
        customRequestId: null,
        paymentAttemptId: null,
      },
    ]);
    expect(
      await database.query(
        'SELECT notification_id FROM notification_email_outbox',
      ),
    ).toEqual([]);
    await expect(
      database.getRepository(Notification).insert({
        recipientId: user.id,
        orderId: order.id,
        type: 'QUOTE_ISSUED',
        title: 'title',
        message: 'message',
        eventKey: randomUUID(),
      }),
    ).rejects.toMatchObject({
      driverError: { constraint: 'notifications_type_check' },
    });
  } finally {
    await harness.stop();
  }
}, 30_000);
