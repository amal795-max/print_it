// One statement gives every section the same PostgreSQL snapshot. Only counts,
// ratios and formatted money leave PostgreSQL, along with bounded detail lists.
export const adminAnalyticsOverviewSql = `
WITH settings AS (
  SELECT $1::date AS from_date, $2::date AS to_date, $3::text AS grouping,
    $4::bigint AS stock_threshold, $5::text AS zone, $6::integer AS stock_limit
),
bounds AS (
  SELECT *,
    from_date::timestamp AT TIME ZONE zone AS start_utc,
    (to_date + 1)::timestamp AT TIME ZONE zone AS end_utc
  FROM settings
),
period_orders AS (
  SELECT o.status, o.total, date_trunc(b.grouping, o.created_at AT TIME ZONE b.zone) AS bucket
  FROM orders o CROSS JOIN bounds b
  WHERE o.created_at >= b.start_utc AND o.created_at < b.end_utc
),
order_totals AS (
  SELECT count(*) AS "createdCount",
    round(coalesce(sum(total) FILTER (WHERE status <> 'CANCELLED'), 0), 2)::text AS "nonCancelledOrderValue",
    json_build_object(
      'PENDING_PAYMENT', count(*) FILTER (WHERE status = 'PENDING_PAYMENT'),
      'CONFIRMED', count(*) FILTER (WHERE status = 'CONFIRMED'),
      'IN_PROGRESS', count(*) FILTER (WHERE status = 'IN_PROGRESS'),
      'READY_FOR_DELIVERY', count(*) FILTER (WHERE status = 'READY_FOR_DELIVERY'),
      'SHIPPED', count(*) FILTER (WHERE status = 'SHIPPED'),
      'DELIVERED', count(*) FILTER (WHERE status = 'DELIVERED'),
      'CANCELLED', count(*) FILTER (WHERE status = 'CANCELLED')
    ) AS "byStatus"
  FROM period_orders
),
period_attempts AS (
  SELECT p.order_id, p.status, p.amount, p.created_at
  FROM payment_attempts p CROSS JOIN bounds b
  WHERE p.created_at >= b.start_utc AND p.created_at < b.end_utc
),
payment_totals AS (
  SELECT count(*) FILTER (WHERE status = 'SUCCEEDED') AS "successfulMockAttempts",
    count(*) FILTER (WHERE status = 'FAILED') AS "failedMockAttempts",
    round(coalesce(sum(amount) FILTER (WHERE status = 'SUCCEEDED'), 0), 2)::text AS "successfulPaymentAmount"
  FROM period_attempts
),
paid_orders AS (
  -- The partial unique index on successful attempts guarantees one row per order.
  SELECT o.id, o.source, o.subtotal, o.shipping_fee, o.total, p.amount AS payment_amount,
    date_trunc(b.grouping, p.created_at AT TIME ZONE b.zone) AS bucket
  FROM period_attempts p JOIN orders o ON o.id = p.order_id CROSS JOIN bounds b
  WHERE p.status = 'SUCCEEDED'
),
paid_sales AS (
  SELECT count(*) AS paid_count, round(avg(total), 2)::text AS average_paid_value,
    coalesce(sum(subtotal), 0) AS merchandise,
    coalesce(sum(shipping_fee), 0) AS shipping,
    coalesce(sum(subtotal) FILTER (WHERE source = 'CATALOG'), 0) AS catalog,
    coalesce(sum(subtotal) FILTER (WHERE source = 'CUSTOM'), 0) AS custom
  FROM paid_orders
),
paid_lines AS (
  SELECT i.product_variant_id, i.quantity, i.line_total, i.estimated_cost
  FROM paid_orders o JOIN order_items i ON i.order_id = o.id
),
line_costs AS (
  SELECT count(*) AS paid_line_count,
    count(*) FILTER (WHERE estimated_cost IS NULL) AS missing_cost_line_count,
    coalesce(sum(estimated_cost), 0) AS known_costs
  FROM paid_lines
),
request_totals AS (
  SELECT count(*) AS all_count,
    count(*) FILTER (WHERE status IN ('SUBMITTED', 'UNDER_REVIEW')) AS awaiting_review,
    count(*) FILTER (WHERE in_range) AS created_count,
    json_build_object(
      'SUBMITTED', count(*) FILTER (WHERE in_range AND status = 'SUBMITTED'),
      'UNDER_REVIEW', count(*) FILTER (WHERE in_range AND status = 'UNDER_REVIEW'),
      'NEEDS_INFO', count(*) FILTER (WHERE in_range AND status = 'NEEDS_INFO'),
      'REJECTED', count(*) FILTER (WHERE in_range AND status = 'REJECTED'),
      'QUOTED', count(*) FILTER (WHERE in_range AND status = 'QUOTED')
    ) AS by_status
  FROM (
    SELECT r.status, r.created_at >= b.start_utc AND r.created_at < b.end_utc AS in_range
    FROM custom_requests r CROSS JOIN bounds b
  ) requests
),
order_buckets AS (
  SELECT bucket, count(*) AS created_count,
    sum(total) FILTER (WHERE status <> 'CANCELLED') AS order_value
  FROM period_orders GROUP BY bucket
),
paid_buckets AS (
  SELECT bucket, count(*) AS paid_count, sum(subtotal) AS merchandise,
    sum(payment_amount) AS successful_payment_amount
  FROM paid_orders GROUP BY bucket
),
series AS (
  SELECT d.bucket, to_char(d.bucket, 'YYYY-MM-DD') AS date,
    coalesce(o.created_count, 0) AS "orderCount",
    round(coalesce(o.order_value, 0), 2)::text AS "nonCancelledOrderValue",
    coalesce(p.paid_count, 0) AS "paidOrderCount",
    round(coalesce(p.merchandise, 0), 2)::text AS "merchandiseSales",
    coalesce(p.paid_count, 0) AS "successfulMockAttempts",
    round(coalesce(p.successful_payment_amount, 0), 2)::text AS "successfulMockPaymentAmount"
  FROM bounds b
  CROSS JOIN LATERAL generate_series(
    date_trunc(b.grouping, b.from_date::timestamp),
    date_trunc(b.grouping, b.to_date::timestamp),
    CASE b.grouping WHEN 'day' THEN interval '1 day' ELSE interval '1 month' END
  ) d(bucket)
  LEFT JOIN order_buckets o ON o.bucket = d.bucket
  LEFT JOIN paid_buckets p ON p.bucket = d.bucket
),
ranked_products AS (
  SELECT v.product_id, sum(i.quantity) AS units, sum(i.line_total) AS merchandise
  FROM paid_lines i JOIN product_variants v ON v.id = i.product_variant_id
  GROUP BY v.product_id
  ORDER BY merchandise DESC, units DESC, v.product_id
  LIMIT 5
),
current_stock AS (
  SELECT v.id, v.product_id, p.title, v.sku, v.stock_quantity, v.unit_cost IS NULL AS missing_cost
  FROM product_variants v JOIN products p ON p.id = v.product_id
  WHERE v.is_active AND p.is_active AND v.fulfillment_mode = 'IN_STOCK'
),
inventory_totals AS (
  SELECT count(*) AS "inStockVariantCount", coalesce(sum(stock_quantity), 0) AS "totalStock",
    count(*) FILTER (WHERE stock_quantity > 0 AND stock_quantity <= b.stock_threshold) AS "lowStockCount",
    count(*) FILTER (WHERE stock_quantity = 0) AS "outOfStockCount",
    count(*) FILTER (WHERE missing_cost) AS "missingCostCount"
  FROM current_stock CROSS JOIN bounds b
),
low_stock AS (
  SELECT id AS "variantId", product_id AS "productId", title AS "productTitle",
    sku, stock_quantity AS "stockQuantity", missing_cost AS "missingCost"
  FROM current_stock CROSS JOIN bounds b
  WHERE stock_quantity > 0 AND stock_quantity <= b.stock_threshold
  ORDER BY stock_quantity, id
  LIMIT (SELECT stock_limit FROM bounds)
)
SELECT b.start_utc AS "startUtc", b.end_utc AS "endUtcExclusive",
  statement_timestamp() AS "generatedAt",
  json_build_object(
    'productCount', (SELECT count(*) FROM products),
    'orderCount', (SELECT count(*) FROM orders),
    'customRequestCount', r.all_count,
    'requestsAwaitingReview', r.awaiting_review
  ) AS overview,
  row_to_json(o) AS orders,
  to_jsonb(p) || jsonb_build_object(
    'paidOrderCount', s.paid_count,
    'averagePaidOrderValue', s.average_paid_value
  ) AS payments,
  json_build_object(
    'merchandiseSubtotal', round(s.merchandise, 2)::text,
    'shippingFees', round(s.shipping, 2)::text,
    'catalogMerchandiseSales', round(s.catalog, 2)::text,
    'customMerchandiseSales', round(s.custom, 2)::text
  ) AS sales,
  json_build_object(
    'knownEstimatedCosts', round(c.known_costs, 2)::text,
    'paidLineCount', c.paid_line_count,
    'missingCostLineCount', c.missing_cost_line_count,
    'costCoveragePercent', coalesce(
      round(100.0 * (c.paid_line_count - c.missing_cost_line_count) / nullif(c.paid_line_count, 0), 2), 0
    ),
    'estimatedGrossProfit', CASE WHEN c.paid_line_count > 0 AND c.missing_cost_line_count = 0
      THEN round(s.merchandise - c.known_costs, 2)::text END
  ) AS costs,
  json_build_object('createdCount', r.created_count, 'byStatus', r.by_status) AS "customRequests",
  (SELECT jsonb_agg(to_jsonb(series) - 'bucket' ORDER BY bucket) FROM series) AS "timeSeries",
  (
    SELECT coalesce(json_agg(json_build_object(
      'productId', top.product_id, 'title', product.title,
      'unitsSold', top.units, 'merchandiseSales', round(top.merchandise, 2)::text
    ) ORDER BY top.merchandise DESC, top.units DESC, top.product_id), '[]'::json)
    FROM ranked_products top JOIN products product ON product.id = top.product_id
  ) AS "topProducts",
  to_jsonb(inv) || jsonb_build_object(
    'lowStockDetails', (
      SELECT coalesce(json_agg(low_stock ORDER BY "stockQuantity", "variantId"), '[]'::json)
      FROM low_stock
    )
  ) AS inventory
FROM bounds b
CROSS JOIN request_totals r
CROSS JOIN order_totals o
CROSS JOIN payment_totals p
CROSS JOIN paid_sales s
CROSS JOIN line_costs c
CROSS JOIN inventory_totals inv
`;
