import { ConfigService } from '@nestjs/config';
import { NotificationWriter } from '../notifications/notification-writer.js';
import { randomUUID } from 'node:crypto';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { CustomRequest } from '../custom-requests/custom-request.entity.js';
import type { OrdersService } from '../orders/orders.service.js';
import { Quote } from './quote.entity.js';
import { QuotesService } from './quotes.service.js';

const requestId = randomUUID();
const adminId = randomUUID();
const quoteId = randomUUID();
const customer = { id: randomUUID(), role: UserRole.CUSTOMER };
const input = {
  quantity: 3,
  material: 'PETG',
  unitPrice: '0.29',
  estimatedProductionDays: 5,
};
const lifetimeMs = 604_800_000;

function setup() {
  const manager = {
    query: vi.fn().mockResolvedValue([]),
    findOne: vi.fn().mockResolvedValue({
      id: requestId,
      status: 'UNDER_REVIEW',
      quantity: input.quantity,
      preferredMaterial: 'PLA',
      preferredColor: 'White',
    }),
    create: vi.fn((_entity: typeof Quote, values: Partial<Quote>) => values),
    save: vi.fn(async (values: Partial<Quote>) => ({ ...values, id: quoteId })),
    update: vi.fn().mockResolvedValue({ affected: 1 }),
  };
  const repository = { findOneBy: vi.fn() };
  const transaction = vi.fn(
    async (_isolation: string, work: (context: typeof manager) => unknown) =>
      work(manager),
  );
  const service = new QuotesService(
    repository as unknown as Repository<Quote>,
    { transaction } as unknown as DataSource,
    {} as OrdersService,
    new NotificationWriter(
      new ConfigService({ ORDER_NOTIFICATIONS_ENABLED: 'false' }),
    ),
  );
  return { manager, repository, transaction, service };
}

describe('QuotesService', () => {
  it('locks the request and persists the quote and request transition in one transaction', async () => {
    const { manager, service, transaction } = setup();
    const result = await service.issue(requestId, adminId, {
      ...input,
      notes: 'Includes design work',
      estimatedCost: '0.41',
    });

    expect(transaction).toHaveBeenCalledExactlyOnceWith(
      'READ COMMITTED',
      expect.any(Function),
    );
    expect(manager.findOne).toHaveBeenCalledExactlyOnceWith(CustomRequest, {
      where: { id: requestId },
      lock: { mode: 'pessimistic_write' },
    });
    expect(manager.create).toHaveBeenCalledExactlyOnceWith(Quote, {
      requestId,
      adminId,
      material: 'PETG',
      quantity: 3,
      unitPrice: '0.29',
      total: '0.87',
      currency: 'SYP',
      estimatedCost: '0.41',
      estimatedDays: 5,
      notes: 'Includes design work',
      status: 'SENT',
      createdAt: result.createdAt,
      expiresAt: result.expiresAt,
    });
    expect(manager.update).toHaveBeenCalledExactlyOnceWith(
      CustomRequest,
      requestId,
      { status: 'QUOTED', updatedAt: result.createdAt },
    );
    expect(manager.findOne.mock.invocationCallOrder[0]).toBeLessThan(
      manager.save.mock.invocationCallOrder[0],
    );
    expect(manager.save.mock.invocationCallOrder[0]).toBeLessThan(
      manager.update.mock.invocationCallOrder[0],
    );
    expect(result.expiresAt.getTime() - result.createdAt.getTime()).toBe(
      lifetimeMs,
    );
    expect(result).toEqual({
      id: quoteId,
      customRequestId: requestId,
      preparedByAdminId: adminId,
      quantity: 3,
      material: 'PETG',
      unitPrice: '0.29',
      total: '0.87',
      currency: 'SYP',
      estimatedProductionDays: 5,
      estimatedCost: '0.41',
      notes: 'Includes design work',
      status: 'SENT',
      createdAt: expect.any(Date),
      expiresAt: expect.any(Date),
    });
  });

  it.each([
    ['0.00', '0.00'],
    ['3333333333.33', '9999999999.99'],
  ])(
    'preserves the exact total for unit price %s',
    async (unitPrice, total) => {
      const { service } = setup();
      await expect(
        service.issue(requestId, adminId, { ...input, unitPrice }),
      ).resolves.toMatchObject({ total, notes: null, estimatedCost: null });
    },
  );

  it.each([
    ['SUBMITTED', 3, '0.29', 409],
    ['NEEDS_INFO', 3, '0.29', 409],
    ['REJECTED', 3, '0.29', 409],
    ['QUOTED', 3, '0.29', 409],
    ['UNDER_REVIEW', 4, '0.29', 400],
    ['UNDER_REVIEW', 3, '3333333333.34', 400],
  ])(
    'rejects state %s with quantity %s and unit price %s when invalid',
    async (status, quantity, unitPrice, expectedStatus) => {
      const { manager, service } = setup();
      manager.findOne.mockResolvedValue({ id: requestId, status, quantity: 3 });
      await expect(
        service.issue(requestId, adminId, { ...input, quantity, unitPrice }),
      ).rejects.toMatchObject({ status: expectedStatus });
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.update).not.toHaveBeenCalled();
    },
  );

  it('maps only the request uniqueness violation to a conflict', async () => {
    const { manager, service } = setup();
    const pgError = (constraint: string) =>
      new QueryFailedError(
        'insert',
        [],
        Object.assign(new Error('duplicate key'), {
          code: '23505',
          constraint,
        }),
      );
    const unrelated = pgError('quotes_pkey');
    manager.save
      .mockRejectedValueOnce(pgError('REL_0c53b33e44ecbc5e82486c076a'))
      .mockRejectedValueOnce(unrelated);
    await expect(
      service.issue(requestId, adminId, input),
    ).rejects.toMatchObject({
      status: 409,
    });
    await expect(service.issue(requestId, adminId, input)).rejects.toBe(
      unrelated,
    );
    expect(manager.update).not.toHaveBeenCalled();
  });

  it('returns effective expiry at the cutoff without changing stored status or exposing cost', async () => {
    const { manager, repository, service, transaction } = setup();
    const issued = await service.issue(requestId, adminId, {
      ...input,
      estimatedCost: '0.40',
    });
    const stored = { ...manager.create.mock.results[0].value, id: quoteId };
    repository.findOneBy.mockResolvedValue(stored);
    const expiry = issued.expiresAt.getTime();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(expiry - 1);
    try {
      await expect(service.get(quoteId, customer)).resolves.toMatchObject({
        status: 'SENT',
      });
      clock.mockReturnValue(expiry);
      const result = await service.get(quoteId, customer);
      expect(result.status).toBe('EXPIRED');
      expect(result).not.toHaveProperty('estimatedCost');
      expect(stored.status).toBe('SENT');
      stored.status = 'ACCEPTED';
      expect((await service.get(quoteId, customer)).status).toBe('ACCEPTED');
      expect(repository.findOneBy).toHaveBeenCalledWith({
        id: quoteId,
        request: { customerId: customer.id },
      });
      expect(transaction).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });
});
