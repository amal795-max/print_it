import 'reflect-metadata';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Socket } from 'node:net';
import { DataSource } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { NotificationEmailRelay } from '../src/notifications/notification-email-relay.js';
import { NotificationEmailOutbox } from '../src/notifications/notification-email-outbox.entity.js';
import { Notification } from '../src/notifications/notification.entity.js';
import { OrderNotificationProducer } from '../src/orders/notifications/order-notification.producer.js';
import {
  workflowNotificationJobId,
  orderNotificationQueue,
} from '../src/orders/notifications/order-notification.job.js';
import { Order } from '../src/orders/order.entity.js';
import { ProductVariant } from '../src/product-variants/product-variant.entity.js';
import { Product } from '../src/products/entities/product.entity.js';
import {
  createAuthFixtures,
  createPostgresHarness,
} from './support/postgres-harness.js';

const redisPortText = process.env.PRINT_IT_E2E_REDIS_PORT;

async function setupOrder(harness: ReturnType<typeof createPostgresHarness>) {
  const app = await harness.start();
  const dataSource = app.get(DataSource);
  const auth = await createAuthFixtures(app);
  const customer = await auth.signIn(await auth.seedUser());
  const admin = await auth.signIn(await auth.seedUser(UserRole.ADMIN));

  const product = await dataSource.getRepository(Product).save({
    title: 'Notification fixture',
    description: 'Example catalog part',
    isActive: true,
  });
  const variant = await dataSource.getRepository(ProductVariant).save({
    productId: product.id,
    sku: randomUUID(),
    material: 'PETG',
    color: 'Black',
    price: '12.35',
    stockQuantity: 5,
    fulfillmentMode: 'IN_STOCK',
    isActive: true,
  });
  const { body: order } = await customer.agent
    .post('/api/v1/orders')
    .set('X-CSRF-Token', customer.token)
    .set('Idempotency-Key', randomUUID())
    .send({
      items: [{ variantId: variant.id, quantity: 1 }],
      shippingAddress: {
        recipientName: 'Order fixture',
        phone: '+15550100000',
        city: 'Damascus',
        details: 'Fixture street',
      },
    })
    .expect(201);
  const orderId: string = order.id;
  await customer.agent
    .post(`/api/v1/orders/${orderId}/payment-attempts`)
    .set('X-CSRF-Token', customer.token)
    .set('Idempotency-Key', randomUUID())
    .send({ testScenario: 'SUCCESS' })
    .expect(201);

  const advance = (status: string) =>
    admin.agent
      .patch(`/api/v1/admin/orders/${orderId}`)
      .set('X-CSRF-Token', admin.token)
      .send({ status });
  return { app, dataSource, orderId, advance };
}

describe.skipIf(!redisPortText)(
  'order notification demo with local Redis and a separate worker',
  () => {
    const redisPort = Number(redisPortText);

    it('moves one committed transition from waiting through a real retry to dry-run completion', async () => {
      if (
        !/^\d+$/.test(redisPortText ?? '') ||
        redisPort < 1 ||
        redisPort > 65_535
      ) {
        throw new Error(
          'Set PRINT_IT_E2E_REDIS_PORT to the disposable Redis service port',
        );
      }
      const inspect = new Queue(orderNotificationQueue, {
        connection: {
          host: '127.0.0.1',
          port: redisPort,
          retryStrategy: () => null,
        },
        skipMetasUpdate: true,
      });
      const harness = createPostgresHarness({
        mockPayments: true,
        orderNotificationsRedisPort: redisPort,
      });
      try {
        const { app, dataSource, orderId, advance } = await setupOrder(harness);
        await advance('DELIVERED').expect(409);
        await advance('READY_FOR_DELIVERY').expect(200);
        const outbox = dataSource.getRepository(NotificationEmailOutbox);
        expect(await outbox.count()).toBe(0);
        await advance('SHIPPED').expect(200);
        await advance('SHIPPED').expect(409);
        const notification = await dataSource
          .getRepository(Notification)
          .findOneByOrFail({
            orderId,
            orderStatus: 'SHIPPED',
          });
        const jobId = workflowNotificationJobId(notification.id);
        expect(await inspect.getJob(jobId)).toBeUndefined();
        expect(await outbox.count()).toBe(1);

        const producer = new OrderNotificationProducer(app.get(ConfigService));
        const relay = new NotificationEmailRelay(dataSource, producer);
        // Model a crash after a lease was claimed and Redis accepted the job.
        await outbox.update(notification.id, {
          claimToken: randomUUID(),
          availableAt: new Date(Date.now() - 1_000),
        });
        await producer.enqueue(notification);
        await Promise.all([relay.runBatch(), relay.runBatch()]);
        expect(await outbox.count()).toBe(0);
        const waiting = (await inspect.getWaiting()).filter(
          (job) => job.id === jobId,
        );
        expect(waiting).toHaveLength(1);
        expect(waiting[0]).toMatchObject({
          id: jobId,
          data: { notificationId: notification.id },
          attemptsMade: 0,
        });

        const locker = dataSource.createQueryRunner();
        await locker.startTransaction();
        let log = '';
        try {
          await locker.query(
            'LOCK TABLE notifications IN ACCESS EXCLUSIVE MODE',
          );
          const worker = spawn(
            process.execPath,
            ['dist/orders/notifications/order-notification.worker.js'],
            {
              env: {
                NODE_ENV: 'test',
                DB_HOST: '127.0.0.1',
                DB_PORT: process.env.DB_PORT,
                DB_USERNAME: process.env.DB_USERNAME,
                DB_PASSWORD: process.env.DB_PASSWORD,
                DB_NAME: process.env.DB_NAME,
                ORDER_NOTIFICATIONS_ENABLED: 'true',
                ORDER_NOTIFICATIONS_REDIS_HOST: '127.0.0.1',
                ORDER_NOTIFICATIONS_REDIS_PORT: String(redisPort),
                ORDER_NOTIFICATIONS_SMTP_SEND: 'true',
              },
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          );
          const exited = once(worker, 'exit');
          worker.stdout.on('data', (chunk: Buffer) => {
            log += chunk.toString();
          });
          worker.stderr.on('data', (chunk: Buffer) => {
            log += chunk.toString();
          });
          try {
            await expect
              .poll(async () => (await inspect.getJob(jobId))?.attemptsMade, {
                timeout: 10_000,
              })
              .toBe(1);
            expect(await (await inspect.getJob(jobId))?.getState()).toBe(
              'delayed',
            );
            await locker.rollbackTransaction();
            await expect
              .poll(async () => (await inspect.getJob(jobId))?.returnvalue, {
                timeout: 5_000,
              })
              .toBe('dry-run');
            const completed = await inspect.getJob(jobId);
            expect(completed?.attemptsMade).toBe(2);
            expect(await completed?.getState()).toBe('completed');
            await expect
              .poll(() => log)
              .toContain(`Order notification completed for ${jobId}: dry-run`);
            expect(log).toContain(
              `attempt 1/3 failed for ${jobId}; retry scheduled`,
            );
            expect(log).not.toContain('@example.test');

            const invalid = await inspect.add(
              'invalid-job',
              { notificationId: notification.id },
              {
                attempts: 3,
              },
            );
            await expect.poll(() => invalid.getState()).toBe('failed');
            const failed = await inspect.getJob(invalid.id!);
            expect(failed).toMatchObject({
              attemptsMade: 1,
              failedReason: 'Invalid order notification job',
            });
          } finally {
            worker.kill('SIGTERM');
            await expect(exited).resolves.toEqual([0, null]);
          }
        } finally {
          await locker.release();
        }
      } finally {
        await inspect.close();
        await harness.stop();
      }
    }, 30_000);

    it('preserves the committed HTTP response when the local Redis connection stalls', async () => {
      const sockets = new Set<Socket>();
      const blackhole = createServer((socket) => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
        socket.resume();
      });
      blackhole.listen(0, '127.0.0.1');
      await once(blackhole, 'listening');
      const address = blackhole.address();
      if (!address || typeof address === 'string')
        throw new Error('Expected a loopback TCP port');
      const harness = createPostgresHarness({
        mockPayments: true,
        orderNotificationsRedisPort: address.port,
      });
      try {
        const { app, dataSource, orderId, advance } = await setupOrder(harness);
        await advance('READY_FOR_DELIVERY').expect(200);
        const { body } = await advance('SHIPPED').timeout(3_000).expect(200);
        expect(body).toMatchObject({ id: orderId, status: 'SHIPPED' });
        await expect(
          dataSource.getRepository(Order).findOneBy({ id: orderId }),
        ).resolves.toMatchObject({ status: 'SHIPPED' });
        const notification = await dataSource
          .getRepository(Notification)
          .findOneByOrFail({ orderId, orderStatus: 'SHIPPED' });
        const outbox = dataSource.getRepository(NotificationEmailOutbox);
        await expect(
          outbox.findOneBy({ notificationId: notification.id }),
        ).resolves.toMatchObject({ attempts: 0 });
        const relay = new NotificationEmailRelay(
          dataSource,
          new OrderNotificationProducer(app.get(ConfigService)),
        );
        await relay.runBatch();
        await expect(
          outbox.findOneBy({ notificationId: notification.id }),
        ).resolves.toMatchObject({ attempts: 1, claimToken: null });
        await expect.poll(() => sockets.size).toBe(0);
      } finally {
        for (const socket of sockets) socket.destroy();
        blackhole.close();
        await once(blackhole, 'close');
        await harness.stop();
      }
    }, 15_000);
  },
);
