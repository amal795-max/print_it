import { NotificationWriter } from '../notifications/notification-writer.js';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import { OrdersService } from '../orders/orders.service.js';
import type { CreateQuoteDto } from './dto/create-quote.dto.js';
import type { QuoteDecisionDto } from './dto/quote-decision.dto.js';
import { Quote } from './quote.entity.js';

const quoteLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const maxTotalCents = 999_999_999_999n; // NUMERIC(12,2)
const quoteRequestUniqueConstraint = 'REL_0c53b33e44ecbc5e82486c076a';
const quoteOrderUniqueConstraint = 'REL_a8f5a693afa8e527e2bd700c64';

@Injectable()
export class QuotesService {
  constructor(
    @InjectRepository(Quote) private readonly quotes: Repository<Quote>,
    private readonly dataSource: DataSource,
    private readonly orders: OrdersService,
    private readonly notificationWriter: NotificationWriter,
  ) {}

  async issue(requestId: string, adminId: string, input: CreateQuoteDto) {
    try {
      return await this.dataSource.transaction(
        'READ COMMITTED',
        async (manager) => {
          // Review and resubmission also lock the request before changing its state.
          const request = await manager.findOne(CustomRequest, {
            where: { id: requestId },
            lock: { mode: 'pessimistic_write' },
          });
          if (!request) throw new NotFoundException('Custom request not found');
          if (request.status !== 'UNDER_REVIEW') throw invalidState();
          if (input.quantity !== request.quantity) {
            throw new BadRequestException(
              'Quote quantity must match the custom request quantity',
            );
          }

          const total = calculateTotal(input.unitPrice, input.quantity);
          const createdAt = new Date();
          const quote = await manager.save(
            manager.create(Quote, {
              requestId: request.id,
              adminId,
              quantity: input.quantity,
              material: input.material,
              unitPrice: input.unitPrice,
              total,
              estimatedCost: input.estimatedCost ?? null,
              currency: 'SYP',
              estimatedDays: input.estimatedProductionDays,
              notes: input.notes ?? null,
              status: 'SENT',
              createdAt,
              expiresAt: new Date(createdAt.getTime() + quoteLifetimeMs),
            }),
          );
          await manager.update(CustomRequest, request.id, {
            status: 'QUOTED',
            updatedAt: createdAt,
          });
          await this.notificationWriter.write(manager, {
            type: 'QUOTE_ISSUED',
            recipientId: request.customerId,
            customRequestId: request.id,
            quoteId: quote.id,
          });
          return {
            ...toQuoteResponse(quote),
            estimatedCost: quote.estimatedCost,
          };
        },
      );
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const { driverError } = error;
        if (
          'code' in driverError &&
          driverError.code === '23505' &&
          'constraint' in driverError &&
          driverError.constraint === quoteRequestUniqueConstraint
        ) {
          throw invalidState();
        }
      }
      throw error;
    }
  }

  async get(id: string, user: Pick<SessionUser, 'id' | 'role'>) {
    const quote =
      user.role === UserRole.CUSTOMER
        ? await this.quotes.findOneBy({ id, request: { customerId: user.id } })
        : null;
    if (!quote) throw new NotFoundException('Quote not found');
    const response = toQuoteResponse(quote);
    if (quote.status === 'SENT' && quote.expiresAt.getTime() <= Date.now()) {
      response.status = 'EXPIRED';
    }
    return response;
  }

  async decide(id: string, customerId: string, input: QuoteDecisionDto) {
    try {
      return await this.decideInTransaction(id, customerId, input);
    } catch (error) {
      if (isPgError(error, '23505', quoteOrderUniqueConstraint)) {
        return this.recoverAcceptedDecision(id, customerId, input);
      }
      if (isPgError(error, '40001') || isPgError(error, '40P01')) {
        throw new ConflictException({
          code: 'DECISION_CONFLICT',
          message: 'The quote decision conflicted with another request; retry',
        });
      }
      throw error;
    }
  }

  async previewShipping(id: string, customerId: string) {
    const quote = await this.quotes.findOneBy({
      id,
      request: { customerId },
    });
    if (!quote) throw new NotFoundException('Quote not found');
    assertDecidable(quote);
    return this.orders.priceCustomOrder(quote);
  }

  private decideInTransaction(
    id: string,
    customerId: string,
    input: QuoteDecisionDto,
  ) {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const quote = await manager.findOne(Quote, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!quote) throw new NotFoundException('Quote not found');

      const request = await manager.findOne(CustomRequest, {
        where: { id: quote.requestId, customerId },
      });
      if (!request) throw new NotFoundException('Quote not found');

      if (input.status === 'ACCEPTED' && quote.status === 'ACCEPTED') {
        const order = await this.orders.findByQuote(manager, quote.id);
        if (!order) throw invalidDecision('Accepted quote has no order');
        return { quote: toQuoteResponse(quote), order };
      }

      assertDecidable(quote);

      if (input.status === 'DECLINED') {
        await manager.update(Quote, quote.id, { status: 'DECLINED' });
        quote.status = 'DECLINED';
        await this.notificationWriter.write(manager, {
          type: 'QUOTE_DECLINED',
          recipientId: request.customerId,
          customRequestId: request.id,
          quoteId: quote.id,
        });
        return { quote: toQuoteResponse(quote), order: null };
      }

      const existingOrder = await this.orders.findByQuote(manager, quote.id);
      if (existingOrder) {
        throw invalidDecision('Quote already has an order');
      }

      await manager.update(Quote, quote.id, { status: 'ACCEPTED' });
      quote.status = 'ACCEPTED';
      const order = await this.orders.createCustom(
        manager,
        quote,
        request,
        input.shippingAddress!,
        input.expectedShippingFee!,
      );
      await this.notificationWriter.write(manager, {
        type: 'QUOTE_ACCEPTED',
        recipientId: request.customerId,
        customRequestId: request.id,
        quoteId: quote.id,
        orderId: order.id,
      });
      return { quote: toQuoteResponse(quote), order };
    });
  }

  private async recoverAcceptedDecision(
    id: string,
    customerId: string,
    input: QuoteDecisionDto,
  ) {
    if (input.status !== 'ACCEPTED') {
      throw invalidDecision('Quote already has an order');
    }
    return this.decideInTransaction(id, customerId, input);
  }
}

function calculateTotal(unitPrice: string, quantity: number) {
  const cents = BigInt(unitPrice.replace('.', '')) * BigInt(quantity);
  if (cents > maxTotalCents) {
    throw new BadRequestException('Quote total exceeds the supported amount');
  }
  const digits = cents.toString().padStart(3, '0');
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
}

function invalidState() {
  return new ConflictException({
    code: 'INVALID_STATE',
    message: 'A quote requires an under-review custom request without a quote',
  });
}

function invalidDecision(message: string) {
  return new ConflictException({ code: 'INVALID_STATE', message });
}

function assertDecidable(quote: Quote) {
  if (
    quote.status === 'EXPIRED' ||
    (quote.status === 'SENT' && quote.expiresAt.getTime() <= Date.now())
  ) {
    throw invalidDecision('Quote has expired');
  }
  if (quote.status !== 'SENT') {
    throw invalidDecision(`Quote is already ${quote.status}`);
  }
}

function isPgError(error: unknown, code: string, constraint?: string) {
  if (!(error instanceof QueryFailedError)) return false;
  const driverError = error.driverError as {
    code?: unknown;
    constraint?: unknown;
  };
  return (
    driverError.code === code &&
    (constraint === undefined || driverError.constraint === constraint)
  );
}

function toQuoteResponse(quote: Quote) {
  return {
    id: quote.id,
    customRequestId: quote.requestId,
    preparedByAdminId: quote.adminId,
    quantity: quote.quantity,
    material: quote.material,
    unitPrice: quote.unitPrice,
    total: quote.total,
    currency: quote.currency,
    estimatedProductionDays: quote.estimatedDays,
    notes: quote.notes,
    status: quote.status,
    expiresAt: quote.expiresAt,
    createdAt: quote.createdAt,
  };
}
