import { BadRequestException } from '@nestjs/common';

export interface AdminAnalyticsQuery {
  from: string;
  to: string;
  groupBy: 'day' | 'month';
  lowStockThreshold: number;
}

const queryKeys = new Set(['from', 'to', 'groupBy', 'lowStockThreshold']);
const millisecondsPerDay = 86_400_000;

function invalid(
  field: string,
  message: string,
  code = 'INVALID_VALUE',
): never {
  throw new BadRequestException({
    code: 'VALIDATION_ERROR',
    message: 'Validation failed',
    details: { fields: [{ field, code, message }] },
  });
}

function readDate(field: 'from' | 'to', value: string | null): string {
  if (
    value !== null &&
    value.length === 10 &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !value.startsWith('0000')
  ) {
    const date = new Date(value);
    if (
      Number.isFinite(date.getTime()) &&
      date.toISOString().slice(0, 10) === value
    ) {
      return value;
    }
  }
  return invalid(
    field,
    `${field} must be a calendar date in YYYY-MM-DD format`,
    'INVALID_FORMAT',
  );
}

export function parseAdminAnalyticsQuery(url: string): AdminAnalyticsQuery {
  // Express's default query parser can truncate the parameter list.
  const queryStart = url.indexOf('?');
  const query = new URLSearchParams(
    queryStart < 0 ? '' : url.slice(queryStart),
  );
  const seen = new Set<string>();
  for (const key of query.keys()) {
    if (!queryKeys.has(key)) {
      invalid(key, `property ${key} should not exist`, 'UNEXPECTED_FIELD');
    }
    if (seen.has(key)) {
      invalid(key, `${key} must appear only once`);
    }
    seen.add(key);
  }

  const from = readDate('from', query.get('from'));
  const to = readDate('to', query.get('to'));
  // UTC calendar arithmetic counts inclusive date labels, regardless of DST.
  const days = (Date.parse(to) - Date.parse(from)) / millisecondsPerDay + 1;
  if (days < 1) invalid('to', 'to must be on or after from');
  if (days > 366) invalid('to', 'The date range may contain at most 366 days');

  const groupBy = query.get('groupBy') ?? 'day';
  if (groupBy !== 'day' && groupBy !== 'month') {
    invalid('groupBy', 'groupBy must be day or month');
  }
  const threshold = query.get('lowStockThreshold') ?? '5';
  if (threshold.length === 0 || /[^0-9]/.test(threshold)) {
    invalid(
      'lowStockThreshold',
      'lowStockThreshold must contain decimal digits',
    );
  }
  const lowStockThreshold = Number(threshold);
  if (!Number.isSafeInteger(lowStockThreshold)) {
    invalid('lowStockThreshold', 'lowStockThreshold must be a safe integer');
  }
  return { from, to, groupBy, lowStockThreshold };
}
