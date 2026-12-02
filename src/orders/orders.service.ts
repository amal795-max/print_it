import {
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { type EntityManager, type Repository } from 'typeorm';
import { sypAmountPattern } from '../common/syp-money.js';
import type { CustomRequest } from '../custom-requests/custom-request.entity.js';
import type { Quote } from '../quotes/quote.entity.js';
import type { OrdersPageDto } from './dto/orders-page.dto.js';
import type { ShippingAddressDto } from './dto/shipping-address.dto.js';
import { OrderItem } from './order-item.entity.js';
import { Order, type ShippingAddressSnapshot } from './order.entity.js';

const maxMoneyCents = 999_999_999_999n;

@Injectable()
export class OrdersService {
  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
  ) {}

  async list(customerId: string, { page, limit }: OrdersPageDto) {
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
    const order = await this.orderRepository.findOne({
      where: { id, customerId },
      relations: { items: { review: true } },
      order: { items: { id: 'ASC' } },
    });
    if (!order) throw new NotFoundException('Order not found');
    return toOrderResponse(order, order.items);
  }

  async findByQuote(manager: EntityManager, quoteId: string) {
    const item = await manager.findOne(OrderItem, {
      where: { quoteId },
      relations: { order: true, review: true },
    });
    return item ? toOrderResponse(item.order, [item]) : null;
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
  const digits = cents.toString().padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function toCents(value: string) {
  if (!sypAmountPattern.test(value)) {
    throw new InternalServerErrorException('Invalid stored monetary amount');
  }
  return BigInt(value.replace('.', ''));
}

export function toOrderResponse(order: Order, items: OrderItem[]) {
  return {
    id: order.id,
    customerId: order.customerId,
    source: order.source,
    status: order.status,
    items: items.map((item) => ({
      id: item.id,
      orderId: item.orderId,
      sourceType: item.quoteId ? 'CUSTOM' : 'CATALOG',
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
    })),
    shippingAddress: order.shippingAddress,
    subtotal: order.subtotal,
    shippingFee: order.shippingFee,
    total: order.total,
    currency: order.currency,
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}
