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
import type { CreateQuoteDto } from './dto/create-quote.dto.js';
import { Quote } from './quote.entity.js';

const quoteLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const maxTotalCents = 999_999_999_999n; // NUMERIC(12,2)
const quoteRequestUniqueConstraint = 'REL_0c53b33e44ecbc5e82486c076a';

@Injectable()
export class QuotesService {
  constructor(
    @InjectRepository(Quote) private readonly quotes: Repository<Quote>,
    private readonly dataSource: DataSource,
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
