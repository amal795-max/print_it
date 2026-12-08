import { In, type EntityManager } from 'typeorm';
import { User } from './user.entity.js';

const customerSummarySelect = {
  id: true,
  fullName: true,
  email: true,
  phone: true,
} as const;

export type CustomerSummary = Pick<User, keyof typeof customerSummarySelect>;

function toCustomerSummary({
  id,
  fullName,
  email,
  phone,
}: User): CustomerSummary {
  return { id, fullName, email, phone };
}

export async function loadCustomerSummary(manager: EntityManager, id: string) {
  const user = await manager.findOne(User, {
    where: { id },
    select: customerSummarySelect,
  });
  return user ? toCustomerSummary(user) : null;
}

export async function loadCustomerSummaries(
  manager: EntityManager,
  rows: ReadonlyArray<{ customerId: string }>,
) {
  const ids = [...new Set(rows.map(({ customerId }) => customerId))];
  if (ids.length === 0) return new Map<string, CustomerSummary>();

  const users = await manager.find(User, {
    where: { id: In(ids) },
    select: customerSummarySelect,
  });
  return new Map(users.map((user) => [user.id, toCustomerSummary(user)]));
}
