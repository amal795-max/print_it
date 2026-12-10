import { QueryFailedError, type EntityManager } from 'typeorm';
import { SeedRefusal } from './config.js';

// Dependency order also applies to batches containing both quotes and their orders.
export const tables = [
  'users',
  'categories',
  'products',
  'product_variants',
  'product_images',
  'custom_requests',
  'request_attachments',
  'quotes',
  'custom_request_messages',
  'orders',
  'order_items',
  'payment_attempts',
  'order_item_reviews',
  'notifications',
  'user_favorite_products',
] as const;

type Table = (typeof tables)[number];
type Row = Record<string, string | number | boolean | Date | object | null>;
export type Totals = Partial<Record<Table, number>>;
export type BatchMode = 'plan' | 'insert' | 'verify';

function identifier(value: string) {
  if (!/^[a-z_]+$/.test(value))
    throw new Error('Invalid internal seed column name');
  return `"${value}"`;
}

export class Batch {
  private readonly rows = new Map<Table, Row[]>();

  add(table: Table, row: Row) {
    const rows = this.rows.get(table);
    if (rows) rows.push(row);
    else this.rows.set(table, [row]);
  }

  async flush(
    manager: EntityManager,
    mode: BatchMode,
    totals: Totals,
    batchSize: number,
  ) {
    for (const table of tables) {
      const rows = this.rows.get(table);
      if (!rows) continue;
      totals[table] = (totals[table] ?? 0) + rows.length;
      if (mode === 'plan') continue;
      for (let offset = 0; offset < rows.length; offset += batchSize) {
        await write(
          manager,
          mode,
          table,
          rows.slice(offset, offset + batchSize),
        );
      }
    }
    if (mode !== 'plan') {
      await assertOrders(
        manager,
        (this.rows.get('orders') ?? []).map(({ id }) => id),
      );
      await assertRequests(
        manager,
        (this.rows.get('custom_requests') ?? []).map(({ id }) => id),
      );
    }
  }
}

async function write(
  manager: EntityManager,
  mode: 'insert' | 'verify',
  table: Table,
  rows: Row[],
) {
  const relation = `public.${identifier(table)}`;
  const columns = Object.keys(rows[0]).map(identifier);
  const selected = columns.join(', ');
  const keys =
    table === 'user_favorite_products' ? ['user_id', 'product_id'] : ['id'];
  const compared =
    mode === 'verify'
      ? columns.filter((column) => column !== '"password_hash"')
      : columns;
  const match = keys
    .map((key) => `actual.${key} = expected.${key}`)
    .join(' AND ');
  const differs = compared
    .map((column) => `actual.${column} IS DISTINCT FROM expected.${column}`)
    .join(' OR ');
  const source =
    mode === 'insert'
      ? `INSERT INTO ${relation} (${selected}) SELECT ${selected} FROM expected RETURNING ${selected}`
      : `SELECT ${selected} FROM ${relation} AS current_row
       WHERE ${keys.length === 1 ? 'current_row.id IN (SELECT id FROM expected)' : '(current_row.user_id, current_row.product_id) IN (SELECT user_id, product_id FROM expected)'}`;
  try {
    const [{ bad }] = await manager.query<{ bad: boolean }[]>(
      `
      WITH expected AS (SELECT * FROM jsonb_populate_recordset(NULL::${relation}, $1::jsonb)),
           actual AS (${source})
      SELECT EXISTS (
        SELECT 1 FROM expected LEFT JOIN actual ON ${match}
        WHERE actual.${keys[0]} IS NULL OR ${differs}
      ) AS bad`,
      [JSON.stringify(rows)],
    );
    if (bad)
      throw new SeedRefusal(
        `Seed rows in ${table} are missing or differ from the original dataset. No rows were overwritten.`,
      );
  } catch (error) {
    if (
      error instanceof QueryFailedError &&
      (error.driverError as { code?: string }).code === '23505'
    ) {
      throw new SeedRefusal(
        `Seed identity or unique value collides in ${table}. The database transaction was rolled back.`,
      );
    }
    throw error;
  }
}

async function assertOrders(manager: EntityManager, ids: Row[string][]) {
  if (ids.length === 0) return;
  const [{ bad }] = await manager.query<{ bad: boolean }[]>(
    `
    SELECT EXISTS (
      SELECT 1 FROM orders o
      CROSS JOIN LATERAL (
        SELECT count(*) AS item_count, sum(i.line_total) AS subtotal,
          bool_and(CASE WHEN o.source = 'CATALOG' THEN
            i.product_variant_id IS NOT NULL AND i.fulfillment_mode = 'IN_STOCK'
          ELSE q.id IS NOT NULL AND q.status = 'ACCEPTED' AND r.customer_id = o.customer_id
            AND i.quantity = q.quantity AND i.unit_price = q.unit_price
            AND i.estimated_cost IS NOT DISTINCT FROM q.estimated_cost
          END) AS source_ok,
          bool_and(v.id IS NULL OR (o.status = 'DELIVERED' AND v.customer_id = o.customer_id AND v.created_at >= o.updated_at)) AS reviews_ok
        FROM order_items i
        LEFT JOIN quotes q ON q.id = i.quote_id
        LEFT JOIN custom_requests r ON r.id = q.request_id
        LEFT JOIN order_item_reviews v ON v.order_item_id = i.id
        WHERE i.order_id = o.id
      ) items
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE p.status = 'SUCCEEDED') AS paid,
          bool_and(p.amount = o.total AND p.currency = o.currency AND p.created_at >= o.created_at) AS attempts_ok
        FROM payment_attempts p WHERE p.order_id = o.id
      ) payments
      WHERE o.id = ANY($1::uuid[]) AND (
        items.item_count = 0 OR items.subtotal <> o.subtotal OR NOT items.source_ok OR NOT items.reviews_ok
        OR (o.source = 'CUSTOM' AND items.item_count <> 1)
        OR payments.paid <> CASE WHEN o.status IN ('PENDING_PAYMENT', 'CANCELLED') THEN 0 ELSE 1 END
        OR payments.attempts_ok = false
      )
    ) AS bad`,
    [ids],
  );
  if (bad)
    throw new SeedRefusal(
      'Post-seed order, payment, or review consistency check failed.',
    );
}

async function assertRequests(manager: EntityManager, ids: Row[string][]) {
  if (ids.length === 0) return;
  const [{ bad }] = await manager.query<{ bad: boolean }[]>(
    `
    SELECT EXISTS (
      SELECT 1 FROM custom_requests r
      LEFT JOIN quotes q ON q.request_id = r.id
      LEFT JOIN order_items i ON i.quote_id = q.id
      WHERE r.id = ANY($1::uuid[]) AND (
        (r.status = 'QUOTED') <> (q.id IS NOT NULL)
        OR (q.id IS NOT NULL AND (q.quantity <> r.quantity OR (q.status = 'ACCEPTED') <> (i.id IS NOT NULL)))
        OR (SELECT count(*) FROM request_attachments a WHERE a.request_id = r.id) NOT BETWEEN 1 AND 5
        OR EXISTS (
          SELECT 1 FROM custom_request_messages m JOIN users u ON u.id = m.sender_id
          WHERE m.custom_request_id = r.id AND (m.sender_role <> u.role
            OR (m.sender_role = 'CUSTOMER' AND m.sender_id <> r.customer_id) OR m.created_at < r.created_at)
        )
      )
    ) AS bad`,
    [ids],
  );
  if (bad)
    throw new SeedRefusal(
      'Post-seed request, quote, attachment, or chat consistency check failed.',
    );
}
