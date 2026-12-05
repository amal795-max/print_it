import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { UnrecoverableError, Worker } from 'bullmq';
import nodemailer from 'nodemailer';
import { DataSource } from 'typeorm';
import { buildPostgresOptions } from '../../config/database.config.js';
import { mailConfig } from '../../config/mail.config.js';
import { foundationEntities } from '../../database/foundation-entities.js';
import { User } from '../../users/user.entity.js';
import { Order } from '../order.entity.js';
import {
  isLocalAddress,
  orderNotificationConfig,
} from './order-notification.config.js';
import {
  orderNotificationQueue,
  type OrderStatusTransition,
} from './order-notification.job.js';
import {
  createOrderNotificationProcessor,
  validNotificationJobId,
} from './order-notification.processor.js';

const logger = new Logger('OrderNotificationWorker');

async function run() {
  const config = new ConfigService();
  const settings = orderNotificationConfig(config);
  if (!settings.enabled || !isLocalAddress(config.get('DB_HOST'))) {
    logger.error(
      'Start the worker in development or test with notifications enabled and explicit loopback Redis and PostgreSQL settings',
    );
    process.exitCode = 1;
    return;
  }

  const database = new DataSource({
    ...buildPostgresOptions(config),
    entities: [User, ...foundationEntities],
    installExtensions: false,
    connectTimeoutMS: 5_000,
    extra: { statement_timeout: 5_000, query_timeout: 6_000 },
  });
  await database.initialize();

  const mail = settings.sendEmail ? mailConfig(config) : undefined;
  const transport =
    mail &&
    nodemailer.createTransport(
      {
        ...mail.transport,
        connectionTimeout: 5_000,
        greetingTimeout: 5_000,
        dnsTimeout: 5_000,
        socketTimeout: 10_000,
      },
      mail.defaults,
    );

  let worker: Worker<OrderStatusTransition> | undefined;
  let stopping = false;
  const stop = () => {
    stopping = true;
    setTimeout(() => {
      logger.error('Order notification worker shutdown timed out');
      process.exit(1);
    }, 15_000).unref();
    void worker?.close().catch(() => {
      logger.error('Could not close the order notification worker');
      process.exitCode = 1;
    });
  };
  try {
    worker = new Worker<OrderStatusTransition>(
      orderNotificationQueue,
      createOrderNotificationProcessor(
        database.getRepository(Order),
        transport && ((message) => transport.sendMail(message)),
      ),
      {
        autorun: false,
        connection: {
          ...settings.connection,
          connectTimeout: 5_000,
          maxRetriesPerRequest: null,
        },
      },
    );

    worker.on('error', () =>
      logger.warn('Order notification worker encountered a queue error'),
    );
    worker.on('ready', () =>
      logger.log(
        `Listening on local Redis in ${transport ? 'SMTP' : 'dry-run'} mode`,
      ),
    );
    worker.on('completed', (job, result: unknown) => {
      const jobId = validNotificationJobId(job);
      logger.log(
        `Order notification completed for ${jobId}: ${String(result)}`,
      );
    });
    worker.on('failed', (job, error) => {
      const jobId = validNotificationJobId(job) ?? 'unknown job';
      const attempt = job?.attemptsMade ?? 0;
      const limit = job?.opts.attempts ?? 1;
      if (attempt >= limit || error instanceof UnrecoverableError) {
        logger.error(
          `Order notification failed for ${jobId} after ${attempt} attempt(s)`,
        );
      } else {
        logger.warn(
          `Order notification attempt ${attempt}/${limit} failed for ${jobId}; retry scheduled`,
        );
      }
    });

    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    await worker.waitUntilReady();
    if (!stopping) await worker.run();
  } catch (error) {
    if (!stopping) throw error;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    try {
      await worker?.close();
    } finally {
      transport?.close();
      await database.destroy();
    }
  }
}

void run().catch(() => {
  logger.error(
    'Order notification worker could not start or stopped unexpectedly',
  );
  process.exitCode = 1;
});
