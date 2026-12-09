import { NotificationWriter } from '../notifications/notification-writer.js';
import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import {
  DataSource,
  In,
  QueryFailedError,
  type EntityManager,
  type Repository,
} from 'typeorm';
import { ProductVariant } from '../product-variants/product-variant.entity.js';
import { OrderItem } from '../orders/order-item.entity.js';
import { Order } from '../orders/order.entity.js';
import { toOrderResponse } from '../orders/orders.service.js';
import type {
  MockPaymentDto,
  MockPaymentScenario,
} from './dto/mock-payment.dto.js';
import { PaymentAttempt } from './payment-attempt.entity.js';

const simulatedFailure = 'SIMULATED_FAILURE';

@Injectable()
export class PaymentAttemptsService {
  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectRepository(PaymentAttempt)
    private readonly attempts: Repository<PaymentAttempt>,
    private readonly notificationWriter: NotificationWriter,
  ) {}

  async list(customerId: string, orderId: string) {
    const owned = await this.orders.existsBy({ id: orderId, customerId });
    if (!owned) throw new NotFoundException('Order not found');

    const attempts = await this.attempts.find({
      where: { orderId },
      order: { createdAt: 'DESC', id: 'ASC' },
    });
    return { data: attempts.map(toPaymentAttemptResponse) };
  }

  async create(
    customerId: string,
    orderId: string,
    idempotencyKey: string,
    input: MockPaymentDto,
  ) {
    this.assertMockMode();
    try {
      return await this.dataSource.transaction(
        'READ COMMITTED',
        async (manager) =>
          this.createInTransaction(
            manager,
            customerId,
            orderId,
            digestIdempotencyKey(idempotencyKey),
            input.testScenario,
          ),
      );
    } catch (error) {
      if (isPgError(error, '40001') || isPgError(error, '40P01')) {
        throw new ConflictException({
          code: 'PAYMENT_CONFLICT',
          message: 'The payment conflicted with another request; retry',
        });
      }
      throw error;
    }
  }

  private async createInTransaction(
    manager: EntityManager,
    customerId: string,
    orderId: string,
    idempotencyKey: string,
    scenario: MockPaymentScenario,
  ) {
    const order = await manager.findOne(Order, {
      where: { id: orderId, customerId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!order) throw new NotFoundException('Order not found');

    const items = await manager.find(OrderItem, {
      where: { orderId },
      relations: { review: true },
      order: { id: 'ASC' },
    });
    const existing = await manager.findOneBy(PaymentAttempt, {
      orderId,
      idempotencyKey,
    });
    if (existing) {
      assertMatchingReplay(existing, scenario);
      return {
        replayed: true,
        body: paymentResult(existing, order, items),
      };
    }

    if (order.status !== 'PENDING_PAYMENT') {
      throw invalidOrderState(order.status);
    }
    if (items.length === 0) {
      throw new ConflictException({
        code: 'INVALID_STATE',
        message: 'Order has no payable items',
      });
    }

    const createdAt = new Date();
    if (scenario === 'FAILURE') {
      const attempt = await manager.save(
        PaymentAttempt,
        manager.create(PaymentAttempt, {
          orderId,
          status: 'FAILED',
          amount: order.total,
          currency: order.currency,
          idempotencyKey,
          failureReason: simulatedFailure,
          createdAt,
        }),
      );
      await this.notificationWriter.write(manager, {
        type: 'PAYMENT_FAILED',
        recipientId: order.customerId,
        orderId: order.id,
        paymentAttemptId: attempt.id,
      });
      return {
        replayed: false,
        body: paymentResult(attempt, order, items),
      };
    }

    if (order.source === 'CATALOG') {
      await deductInStockInventory(manager, items);
    }
    const attempt = await manager.save(
      PaymentAttempt,
      manager.create(PaymentAttempt, {
        orderId,
        status: 'SUCCEEDED',
        amount: order.total,
        currency: order.currency,
        idempotencyKey,
        failureReason: null,
        createdAt,
      }),
    );
    await manager.update(Order, order.id, {
      status: 'CONFIRMED',
      updatedAt: createdAt,
    });
    order.status = 'CONFIRMED';
    order.updatedAt = createdAt;
    await this.notificationWriter.write(manager, {
      type: 'PAYMENT_SUCCEEDED',
      recipientId: order.customerId,
      orderId: order.id,
      paymentAttemptId: attempt.id,
    });
    return {
      replayed: false,
      body: paymentResult(attempt, order, items),
    };
  }

  private assertMockMode() {
    const enabled = this.config.get<string>('MOCK_PAYMENTS_ENABLED') === 'true';
    const environment = this.config.get<string>('NODE_ENV');
    const safeEnvironment =
      environment === 'development' || environment === 'test';
    if (!enabled || !safeEnvironment) {
      throw new NotFoundException({
        code: 'MOCK_PAYMENTS_DISABLED',
        message: 'Mock payments are disabled',
      });
    }
  }
}

async function deductInStockInventory(
  manager: EntityManager,
  items: OrderItem[],
) {
  const stockItems = items.filter(
    (item) => item.fulfillmentMode === 'IN_STOCK',
  );
  if (stockItems.length === 0) return;

  const ids = stockItems
    .map((item) => item.productVariantId)
    .filter((id): id is string => id !== null)
    .sort();
  const variants = await manager.find(ProductVariant, {
    where: { id: In(ids) },
    order: { id: 'ASC' },
    lock: { mode: 'pessimistic_write' },
  });
  const byId = new Map(variants.map((variant) => [variant.id, variant]));

  for (const item of stockItems) {
    const variant = item.productVariantId
      ? byId.get(item.productVariantId)
      : undefined;
    if (
      !variant ||
      variant.fulfillmentMode !== 'IN_STOCK' ||
      variant.stockQuantity < item.quantity
    ) {
      throw outOfStock();
    }
  }
  for (const item of stockItems) {
    const variant = byId.get(item.productVariantId!)!;
    variant.stockQuantity -= item.quantity;
    await manager.update(ProductVariant, variant.id, {
      stockQuantity: variant.stockQuantity,
      updatedAt: new Date(),
    });
  }
}

function assertMatchingReplay(
  attempt: PaymentAttempt,
  scenario: MockPaymentScenario,
) {
  const matches =
    (scenario === 'SUCCESS' && attempt.status === 'SUCCEEDED') ||
    (scenario === 'FAILURE' &&
      attempt.status === 'FAILED' &&
      attempt.failureReason === simulatedFailure);
  if (!matches) {
    throw new ConflictException({
      code: 'IDEMPOTENCY_KEY_REUSED',
      message: 'Idempotency-Key was already used with a different request',
    });
  }
}

function paymentResult(
  attempt: PaymentAttempt,
  order: Order,
  items: OrderItem[],
) {
  return {
    attempt: toPaymentAttemptResponse(attempt),
    order: toOrderResponse(order, items),
  };
}

function toPaymentAttemptResponse(attempt: PaymentAttempt) {
  return {
    id: attempt.id,
    orderId: attempt.orderId,
    status: attempt.status,
    amount: attempt.amount,
    currency: attempt.currency,
    failureReason: attempt.failureReason,
    createdAt: attempt.createdAt,
  };
}

function digestIdempotencyKey(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function invalidOrderState(status: Order['status']) {
  return new ConflictException({
    code: 'INVALID_STATE',
    message: `Order cannot be paid while ${status}`,
  });
}

function outOfStock() {
  return new ConflictException({
    code: 'OUT_OF_STOCK',
    message: 'One or more order items are out of stock',
  });
}

function isPgError(error: unknown, code: string) {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError = error.driverError as { code?: unknown };
  return driverError.code === code;
}
