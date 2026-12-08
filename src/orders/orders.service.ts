import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash } from 'node:crypto';
import {
  In,
  QueryFailedError,
  type EntityManager,
  type Repository,
} from 'typeorm';
import { sypAmountPattern } from '../common/syp-money.js';
import type { CustomRequest } from '../custom-requests/custom-request.entity.js';
import { Notification } from '../notifications/notification.entity.js';
import { orderStatusNotificationText } from '../notifications/order-status-notification.js';
import { ProductVariant } from '../product-variants/product-variant.entity.js';
import type { Quote } from '../quotes/quote.entity.js';
import {
  loadCustomerSummaries,
  loadCustomerSummary,
  type CustomerSummary,
} from '../users/customer-summary.js';
import type { AdminAdvanceOrderDto } from './dto/admin-advance-order.dto.js';
import type { AdminOrdersPageDto } from './dto/admin-orders-page.dto.js';
import type { CancelOrderDto } from './dto/cancel-order.dto.js';
import type { CreateCatalogOrderDto } from './dto/create-catalog-order.dto.js';
import type { OrdersPageDto } from './dto/orders-page.dto.js';
import type { ShippingAddressDto } from './dto/shipping-address.dto.js';
import { OrderNotificationProducer } from './notifications/order-notification.producer.js';
import { OrderItem } from './order-item.entity.js';
import { Order, type ShippingAddressSnapshot } from './order.entity.js';
import { assertAdminOrderTransition } from './order-status.transitions.js';

const maxMoneyCents = 999_999_999_999n;

@Injectable()
export class OrdersService {
  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(ProductVariant)
    private readonly variantRepository: Repository<ProductVariant>,
    private readonly notifications: OrderNotificationProducer,
  ) {}

  async list(customerId: string, { page, limit }: OrdersPageDto) {
    this.requireAuthenticatedCustomer(customerId);
    const [orders, total] = await this.orderRepository.findAndCount({
      where: { customerId },
      relations: { items: { review: true } },
      order: { createdAt: 'DESC', id: 'ASC', items: { id: 'ASC' } },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      data: orders.map((order) => toOrderResponse(order, order.items)),
      pagination: { page, limit, total },
    };
  }

  async get(customerId: string, id: string) {
    this.requireAuthenticatedCustomer(customerId);
    const order = await this.findOwnedOrder(customerId, id);
    return toOrderResponse(order, order.items);
  }

  async listForAdmin({ page, limit, status }: AdminOrdersPageDto) {
    // Do not nest relation order with relationLoadStrategy:'query' — TypeORM throws 500.
    const [orders, total] = await this.orderRepository.findAndCount({
      where: status ? { status } : {},
      relationLoadStrategy: 'query',
      relations: { items: { review: true } },
      order: { createdAt: 'DESC', id: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const customers = await loadCustomerSummaries(
      this.orderRepository.manager,
      orders,
    );
    return {
      data: orders.map((order) => {
        const items = [...(order.items ?? [])].sort((a, b) =>
          a.id.localeCompare(b.id),
        );
        return toAdminOrderResponse(
          order,
          items,
          customers.get(order.customerId) ?? null,
        );
      }),
      pagination: { page, limit, total },
    };
  }

  async getForAdmin(id: string) {
    const order = await this.orderRepository.findOne({
      where: { id },
      relationLoadStrategy: 'query',
      relations: { items: { review: true } },
    });
    if (!order) throw new NotFoundException('Order not found');
    const customer = await loadCustomerSummary(
      this.orderRepository.manager,
      order.customerId,
    );
    const items = [...(order.items ?? [])].sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    return toAdminOrderResponse(order, items, customer);
  }

  async findByQuote(manager: EntityManager, quoteId: string) {
    const item = await manager.findOne(OrderItem, {
      where: { quoteId },
      relations: { order: true, review: true },
    });
    return item ? toOrderResponse(item.order, [item]) : null;
  }

  /**
   * Creates a CATALOG order from browser cart. Only IN_STOCK variants are accepted.
   * Prices and shippingFee are server-owned. Stock is checked but not reserved.
   */
  async createCatalog(
    customerId: string,
    idempotencyKey: string,
    dto: CreateCatalogOrderDto,
  ) {
    this.requireAuthenticatedCustomer(customerId);
    const keyDigest = digestIdempotencyKey(idempotencyKey);
    const existing = await this.findByIdempotencyKey(customerId, keyDigest);
    if (existing) {
      this.assertCatalogReplayMatches(existing, dto);
      return {
        order: toOrderResponse(existing, existing.items),
        replayed: true,
      };
    }

    this.assertUniqueVariantIds(dto.items.map((item) => item.variantId));
    const resolved = await this.resolveCatalogLines(dto);
    const shippingFee = this.shippingFee();
    const subtotal = resolved.reduce(
      (sum, line) => addMoney(sum, line.lineTotal),
      '0.00',
    );
    const total = addMoney(subtotal, shippingFee);
    const shippingAddress = toShippingAddressSnapshot(dto.shippingAddress);
    const now = new Date();

    try {
      const saved = await this.orderRepository.manager.transaction(
        async (manager) => {
          const order = await manager.save(
            Order,
            manager.create(Order, {
              customerId,
              source: 'CATALOG',
              status: 'PENDING_PAYMENT',
              shippingAddress,
              subtotal,
              shippingFee,
              total,
              currency: 'SYP',
              idempotencyKey: keyDigest,
              createdAt: now,
              updatedAt: now,
            }),
          );
          const items = await manager.save(
            OrderItem,
            resolved.map((line) =>
              manager.create(OrderItem, {
                orderId: order.id,
                productVariantId: line.variantId,
                quoteId: null,
                titleSnapshot: line.title,
                materialSnapshot: line.material,
                colorSnapshot: line.color,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                lineTotal: line.lineTotal,
                estimatedCost: line.estimatedCost,
                fulfillmentMode: line.fulfillmentMode,
                estimatedProductionDays: line.estimatedProductionDays,
              }),
            ),
          );
          return { order, items };
        },
      );

      return {
        order: toOrderResponse(saved.order, saved.items),
        replayed: false,
      };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const raced = await this.findByIdempotencyKey(customerId, keyDigest);
      if (!raced) throw error;
      this.assertCatalogReplayMatches(raced, dto);
      return {
        order: toOrderResponse(raced, raced.items),
        replayed: true,
      };
    }
  }

  /**
   * Cancels an unpaid order. Owner-only and PENDING_PAYMENT only.
   */
  async cancel(customerId: string, id: string, _dto: CancelOrderDto) {
    this.requireAuthenticatedCustomer(customerId);
    return this.orderRepository.manager.transaction(async (manager) => {
      // Lock the order row alone — FOR UPDATE with JOINed relations fails on PostgreSQL.
      const order = await manager.findOne(Order, {
        where: { id, customerId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new NotFoundException('Order not found');
      if (order.status !== 'PENDING_PAYMENT') {
        throw new ConflictException({
          code: 'INVALID_STATE',
          message: `Order cannot be cancelled while ${order.status}`,
        });
      }

      order.status = 'CANCELLED';
      order.updatedAt = new Date();
      const saved = await manager.save(Order, order);
      const items = await manager.find(OrderItem, {
        where: { orderId: saved.id },
        relations: { review: true },
        order: { id: 'ASC' },
      });
      return toOrderResponse(saved, items);
    });
  }

  /**
   * Advances fulfillment for ADMIN. Allowed steps:
   * CONFIRMED→IN_PROGRESS→READY_FOR_DELIVERY→SHIPPED→DELIVERED;
   * CONFIRMED→READY_FOR_DELIVERY when every item is IN_STOCK.
   * PENDING_PAYMENT cancellation remains customer-only.
   */
  async advanceForAdmin(id: string, dto: AdminAdvanceOrderDto) {
    const { response, transition } =
      await this.orderRepository.manager.transaction(async (manager) => {
        const order = await manager.findOne(Order, {
          where: { id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!order) throw new NotFoundException('Order not found');

        const items = await manager.find(OrderItem, {
          where: { orderId: order.id },
          relations: { review: true },
          order: { id: 'ASC' },
        });
        if (items.length === 0) {
          throw new ConflictException({
            code: 'INVALID_STATE',
            message: 'Order has no items to advance',
          });
        }

        const allItemsInStock = items.every(
          (item) => item.fulfillmentMode === 'IN_STOCK',
        );
        const from = order.status;
        assertAdminOrderTransition(from, dto.status, allItemsInStock);
        const customer = await loadCustomerSummary(manager, order.customerId);

        order.status = dto.status;
        order.updatedAt = new Date();
        const saved = await manager.save(Order, order);
        await manager.insert(Notification, {
          recipientId: saved.customerId,
          orderId: saved.id,
          type: 'ORDER_STATUS_CHANGED',
          orderStatus: dto.status,
          ...orderStatusNotificationText[dto.status],
        });
        return {
          response: toAdminOrderResponse(saved, items, customer),
          transition: { orderId: saved.id, from, to: dto.status },
        };
      });
    await this.notifications.enqueue(transition);
    return response;
  }

  priceCustomOrder(quote: Pick<Quote, 'total' | 'currency'>) {
    const shippingFee = this.shippingFee();
    return {
      subtotal: quote.total,
      shippingFee,
      total: addMoney(quote.total, shippingFee),
      currency: quote.currency,
    };
  }

  async createCustom(
    manager: EntityManager,
    quote: Quote,
    request: CustomRequest,
    shippingAddress: ShippingAddressDto,
    expectedShippingFee: string,
  ) {
    const pricing = this.priceCustomOrder(quote);
    if (expectedShippingFee !== pricing.shippingFee) {
      throw new ConflictException({
        code: 'SHIPPING_PRICE_CHANGED',
        message:
          'The shipping fee changed. Refresh the preview and confirm again.',
      });
    }
    const now = new Date();
    const shippingAddressSnapshot = toShippingAddressSnapshot(shippingAddress);
    const order = await manager.save(
      Order,
      manager.create(Order, {
        customerId: request.customerId,
        source: 'CUSTOM',
        status: 'PENDING_PAYMENT',
        shippingAddress: shippingAddressSnapshot,
        ...pricing,
        idempotencyKey: `quote:${quote.id}`,
        createdAt: now,
        updatedAt: now,
      }),
    );
    const item = await manager.save(
      OrderItem,
      manager.create(OrderItem, {
        orderId: order.id,
        productVariantId: null,
        quoteId: quote.id,
        titleSnapshot: request.title,
        materialSnapshot: quote.material,
        // preferredColor is a customer preference, not an approved quote spec.
        colorSnapshot: null,
        quantity: quote.quantity,
        unitPrice: quote.unitPrice,
        lineTotal: quote.total,
        estimatedCost: quote.estimatedCost,
        fulfillmentMode: 'MADE_TO_ORDER',
        estimatedProductionDays: quote.estimatedDays,
      }),
    );
    return toOrderResponse(order, [item]);
  }

  private async findOwnedOrder(customerId: string, id: string) {
    const order = await this.orderRepository.findOne({
      where: { id, customerId },
      relations: { items: { review: true } },
      order: { items: { id: 'ASC' } },
    });
    if (!order) throw new NotFoundException('Order not found');
    return order;
  }

  private async findByIdempotencyKey(
    customerId: string,
    idempotencyKey: string,
  ) {
    return this.orderRepository.findOne({
      where: { customerId, idempotencyKey },
      relations: { items: { review: true } },
      order: { items: { id: 'ASC' } },
    });
  }

  private assertUniqueVariantIds(variantIds: string[]) {
    if (new Set(variantIds).size !== variantIds.length) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        details: {
          fields: [
            {
              field: 'items',
              code: 'DUPLICATE_VARIANT',
              message: 'Each variantId must occur at most once',
            },
          ],
        },
      });
    }
  }

  private async resolveCatalogLines(dto: CreateCatalogOrderDto) {
    const variants = await this.variantRepository.find({
      where: { id: In(dto.items.map((item) => item.variantId)) },
      relations: { product: true },
    });
    const byId = new Map(variants.map((variant) => [variant.id, variant]));

    return dto.items.map((item) => {
      const variant = byId.get(item.variantId);
      if (!variant) {
        throw new NotFoundException('Product variant not found');
      }
      if (!variant.isActive || !variant.product?.isActive) {
        throw new ConflictException({
          code: 'VARIANT_NOT_ORDERABLE',
          message: 'One or more variants are not available for checkout',
        });
      }
      if (variant.fulfillmentMode !== 'IN_STOCK') {
        throw new ConflictException({
          code: 'VARIANT_NOT_ORDERABLE',
          message: 'Catalog checkout accepts only IN_STOCK variants',
        });
      }
      if (variant.stockQuantity < item.quantity) {
        throw new ConflictException({
          code: 'INSUFFICIENT_STOCK',
          message: 'Insufficient IN_STOCK availability for one or more items',
        });
      }

      const unitPrice = variant.price;
      const lineTotal = multiplyMoney(unitPrice, item.quantity);
      const estimatedCost =
        variant.unitCost == null
          ? null
          : multiplyMoney(variant.unitCost, item.quantity);

      return {
        variantId: variant.id,
        quantity: item.quantity,
        title: variant.product.title,
        material: variant.material,
        color: variant.color,
        unitPrice,
        lineTotal,
        estimatedCost,
        fulfillmentMode: variant.fulfillmentMode,
        estimatedProductionDays: variant.estimatedProductionDays,
      };
    });
  }

  private assertCatalogReplayMatches(
    order: Order,
    dto: CreateCatalogOrderDto,
  ) {
    if (order.source !== 'CATALOG') {
      throw idempotencyConflict();
    }

    const existing = [...(order.items ?? [])]
      .map((item) => ({
        variantId: item.productVariantId,
        quantity: item.quantity,
      }))
      .sort((a, b) => String(a.variantId).localeCompare(String(b.variantId)));
    const incoming = [...dto.items]
      .map((item) => ({
        variantId: item.variantId,
        quantity: item.quantity,
      }))
      .sort((a, b) => a.variantId.localeCompare(b.variantId));

    if (JSON.stringify(existing) !== JSON.stringify(incoming)) {
      throw idempotencyConflict();
    }

    const address = order.shippingAddress;
    const next = dto.shippingAddress;
    if (
      address.recipientName !== next.recipientName ||
      address.phone !== next.phone ||
      address.city !== next.city ||
      address.details !== next.details ||
      address.latitude !== next.latitude ||
      address.longitude !== next.longitude
    ) {
      throw idempotencyConflict();
    }
  }

  private requireAuthenticatedCustomer(customerId: string) {
    if (!customerId) {
      throw new UnauthorizedException('Authentication required');
    }
  }

  private shippingFee() {
    const value = this.config.get<string>('SHIPPING_FEE_SYP');
    if (typeof value !== 'string' || !sypAmountPattern.test(value)) {
      throw new InternalServerErrorException(
        'SHIPPING_FEE_SYP must be configured as a non-negative SYP amount with two decimal places',
      );
    }
    return value;
  }
}

function toShippingAddressSnapshot(
  address: ShippingAddressDto,
): ShippingAddressSnapshot {
  const text = {
    recipientName: address.recipientName,
    phone: address.phone,
    city: address.city,
    details: address.details,
  };
  return address.latitude === undefined
    ? text
    : {
        ...text,
        latitude: address.latitude,
        longitude: address.longitude!,
      };
}

function addMoney(left: string, right: string) {
  const cents = toCents(left) + toCents(right);
  if (cents > maxMoneyCents) {
    throw new InternalServerErrorException(
      'Configured shipping fee exceeds the supported order total',
    );
  }
  return fromCents(cents);
}

function multiplyMoney(unitPrice: string, quantity: number) {
  const cents = toCents(unitPrice) * BigInt(quantity);
  if (cents > maxMoneyCents) {
    throw new InternalServerErrorException(
      'Line total exceeds the supported monetary range',
    );
  }
  return fromCents(cents);
}

function fromCents(cents: bigint) {
  const digits = cents.toString().padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function toCents(value: string) {
  if (!sypAmountPattern.test(value)) {
    throw new InternalServerErrorException('Invalid stored monetary amount');
  }
  return BigInt(value.replace('.', ''));
}

function digestIdempotencyKey(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function idempotencyConflict() {
  return new ConflictException({
    code: 'IDEMPOTENCY_KEY_REUSED',
    message: 'Idempotency-Key was already used with a different request',
  });
}

function isUniqueViolation(error: unknown): boolean {
  if (!(error instanceof QueryFailedError)) return false;
  const withCode = error as QueryFailedError & {
    code?: string;
    driverError?: { code?: string };
  };
  return withCode.code === '23505' || withCode.driverError?.code === '23505';
}

export function toOrderResponse(order: Order, items: OrderItem[]) {
  return {
    id: order.id,
    customerId: order.customerId,
    source: order.source,
    status: order.status,
    items: items.map((item) => toOrderItemResponse(item)),
    shippingAddress: order.shippingAddress,
    subtotal: order.subtotal,
    shippingFee: order.shippingFee,
    total: order.total,
    currency: order.currency,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export function toAdminOrderResponse(
  order: Order,
  items: OrderItem[],
  customer: CustomerSummary | null,
) {
  return {
    ...toOrderResponse(order, items),
    customer,
    items: items.map((item) => ({
      ...toOrderItemResponse(item),
      estimatedCost: item.estimatedCost,
    })),
  };
}

function toOrderItemResponse(item: OrderItem) {
  return {
    id: item.id,
    orderId: item.orderId,
    sourceType: item.quoteId ? ('CUSTOM' as const) : ('CATALOG' as const),
    productVariantId: item.productVariantId,
    quoteId: item.quoteId,
    title: item.titleSnapshot,
    material: item.materialSnapshot,
    color: item.colorSnapshot,
    quantity: item.quantity,
    unitPrice: item.unitPrice,
    lineTotal: item.lineTotal,
    reviewed: Boolean(item.review),
    fulfillmentMode: item.fulfillmentMode,
    estimatedProductionDays: item.estimatedProductionDays,
  };
}

