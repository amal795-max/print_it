import { createHash } from 'node:crypto';
import type { CustomRequestStatus } from '../../custom-requests/custom-request.entity.js';
import type { NotificationType } from '../../notifications/notification.entity.js';
import { orderStatusNotificationText } from '../../notifications/order-status-notification.js';
import type { OrderSource, OrderStatus } from '../../orders/order.entity.js';
import type { FulfillmentMode } from '../../product-variants/product-variant.entity.js';
import type { QuoteStatus } from '../../quotes/quote.entity.js';
import {
  cents,
  day,
  hour,
  money,
  type Account,
  type SeedRecords,
} from './records.js';
import type { Batch } from './write-batch.js';

const fulfillment = [
  'IN_PROGRESS',
  'READY_FOR_DELIVERY',
  'SHIPPED',
  'DELIVERED',
] as const;
const orderStates = [
  'PENDING_PAYMENT',
  'CONFIRMED',
  ...fulfillment,
  'CANCELLED',
] as const;
const requestStates = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'NEEDS_INFO',
  'REJECTED',
  'QUOTED',
  'QUOTED',
  'QUOTED',
  'QUOTED',
  'QUOTED',
  'QUOTED',
] as const satisfies readonly CustomRequestStatus[];
const quoteStates = [
  'SENT',
  'DECLINED',
  'EXPIRED',
  'ACCEPTED',
  'ACCEPTED',
  'ACCEPTED',
] as const satisfies readonly QuoteStatus[];
const cities = ['دمشق', 'حلب', 'حمص', 'حماة', 'اللاذقية', 'طرطوس', 'السويداء'];
const requestTitles = [
  'قطعة تثبيت لمقبض درج',
  'غطاء واقٍ لحساس صغير',
  'دليل لتمرير كابل',
  'قاعدة عرض صغيرة',
];
const reviewComments = [
  'القطعة مطابقة للمقاس المطلوب.',
  'التغليف جيد والتركيب سهل.',
  'وصلت القطعة بحالة ممتازة.',
  'تحتاج الحواف إلى تنعيم بسيط.',
];
const noticeTitles = {
  REQUEST_SUBMITTED: 'تم استلام طلب التصنيع',
  REQUEST_RESUBMITTED: 'تم استلام تحديث الطلب',
  REQUEST_UNDER_REVIEW: 'طلب التصنيع قيد المراجعة',
  REQUEST_NEEDS_INFO: 'نحتاج إلى قياسات إضافية',
  REQUEST_REJECTED: 'تعذّر تنفيذ طلب التصنيع',
  QUOTE_ISSUED: 'عرض السعر جاهز',
  QUOTE_DECLINED: 'تم تسجيل رفض العرض',
  QUOTE_EXPIRED: 'انتهت صلاحية عرض السعر',
  QUOTE_ACCEPTED: 'تم قبول العرض وإنشاء الطلب',
  ORDER_CREATED: 'تم إنشاء الطلب',
  ORDER_CANCELLED: 'تم إلغاء الطلب',
  PAYMENT_FAILED: 'تعذّر إتمام الدفع',
  PAYMENT_SUCCEEDED: 'تم الدفع وتأكيد الطلب',
} satisfies Record<Exclude<NotificationType, 'ORDER_STATUS_CHANGED'>, string>;

type NoticeLinks = {
  order_id?: string;
  custom_request_id?: string;
  quote_id?: string;
  payment_attempt_id?: string;
};

function notice(
  records: SeedRecords,
  batch: Batch,
  customer: Account,
  at: number,
  event:
    | {
        type: 'ORDER_STATUS_CHANGED';
        order_id: string;
        status: keyof typeof orderStatusNotificationText;
      }
    | ({ type: keyof typeof noticeTitles; eventKey: string } & NoticeLinks),
) {
  const { type } = event;
  const statusChange = type === 'ORDER_STATUS_CHANGED';
  const key = statusChange
    ? `${event.order_id}/${event.status}`
    : event.eventKey;
  const id = records.id('notification', key);
  const copy = statusChange
    ? orderStatusNotificationText[event.status]
    : {
        title: noticeTitles[type],
        message: 'يمكنك الاطلاع على التفاصيل من حسابك.',
      };
  batch.add('notifications', {
    id,
    recipient_id: customer.id,
    order_id: event.order_id ?? null,
    custom_request_id: !statusChange ? (event.custom_request_id ?? null) : null,
    quote_id: !statusChange ? (event.quote_id ?? null) : null,
    payment_attempt_id: !statusChange
      ? (event.payment_attempt_id ?? null)
      : null,
    event_key: statusChange ? null : key,
    type,
    order_status: statusChange ? event.status : null,
    ...copy,
    created_at: new Date(at),
    read_at:
      Number.parseInt(id.slice(0, 2), 16) % 3 === 0 && at + hour <= records.asOf
        ? new Date(at + hour)
        : null,
  });
}

type Line = {
  product_variant_id: string | null;
  quote_id: string | null;
  title_snapshot: string;
  material_snapshot: string;
  color_snapshot: string | null;
  quantity: number;
  unit_price: string;
  line_total: string;
  estimated_cost: string | null;
  fulfillment_mode: FulfillmentMode;
  estimated_production_days: number | null;
};

function seedIdempotencyKey(id: string): string {
  return createHash('sha256').update(`db-seed:${id}`).digest('hex');
}

function order(
  records: SeedRecords,
  batch: Batch,
  input: {
    key: string;
    index: number;
    source: OrderSource;
    status: OrderStatus;
    customer: Account;
    created: number;
    lines: Line[];
  },
) {
  const { key, index, source, status, customer, created, lines } = input;
  const id = records.id('order', key);
  const subtotal = lines.reduce(
    (sum, line) => sum + cents(line.line_total),
    0n,
  );
  const shipping = cents(records.config.shippingFee);
  const total = money(subtotal + shipping);
  const paymentTime = created + 3 * hour;
  const madeToOrder = source === 'CUSTOM';
  const readyTime =
    paymentTime + (lines[0].estimated_production_days ?? 1) * day;
  const statusDates = {
    PENDING_PAYMENT: created,
    CONFIRMED: paymentTime,
    IN_PROGRESS: paymentTime + hour,
    READY_FOR_DELIVERY: readyTime,
    SHIPPED: readyTime + 12 * hour,
    DELIVERED: readyTime + 24 * hour,
    CANCELLED: created + 5 * hour,
  };
  batch.add('orders', {
    id,
    customer_id: customer.id,
    source,
    status,
    shipping_address: {
      recipientName: customer.full_name,
      phone: customer.phone,
      city: cities[index % cities.length],
      details: `عنوان تجريبي، بناء ${(index % 80) + 1}`,
    },
    subtotal: money(subtotal),
    shipping_fee: money(shipping),
    total,
    currency: 'SYP',
    idempotency_key: madeToOrder
      ? `quote:${lines[0].quote_id}`
      : seedIdempotencyKey(id),
    created_at: new Date(created),
    updated_at: new Date(statusDates[status]),
  });
  if (!madeToOrder) {
    notice(records, batch, customer, created, {
      type: 'ORDER_CREATED',
      eventKey: `ORDER_CREATED:${id}`,
      order_id: id,
    });
  }
  const successful = status !== 'PENDING_PAYMENT' && status !== 'CANCELLED';
  const failed =
    index % 4 === 1 ||
    status === 'CANCELLED' ||
    (status === 'PENDING_PAYMENT' && index % 2 === 0);
  if (failed) payment('FAILED', created + hour);
  if (successful) payment('SUCCEEDED', paymentTime);
  if (status === 'CANCELLED') {
    notice(records, batch, customer, statusDates.CANCELLED, {
      type: 'ORDER_CANCELLED',
      eventKey: `ORDER_CANCELLED:${id}`,
      order_id: id,
    });
  }
  const stages = fulfillment.findIndex((stage) => stage === status) + 1;
  const skipProduction = !madeToOrder && index % 3 === 0 && stages >= 2;
  for (const stage of fulfillment.slice(0, stages)) {
    if (stage === 'IN_PROGRESS' && skipProduction) continue;
    notice(records, batch, customer, statusDates[stage], {
      type: 'ORDER_STATUS_CHANGED',
      order_id: id,
      status: stage,
    });
  }
  for (const [position, line] of lines.entries()) {
    const itemId = records.id('item', `${key}/${position}`);
    batch.add('order_items', { id: itemId, order_id: id, ...line });
    if (status === 'DELIVERED' && (index % 4 !== 0 || position === 0)) {
      batch.add('order_item_reviews', {
        id: records.id('review', `${key}/${position}`),
        order_item_id: itemId,
        customer_id: customer.id,
        rating: 1 + records.random('rating', index + position, 5),
        comment:
          index % 3 === 0
            ? null
            : reviewComments[(index + position) % reviewComments.length],
        created_at: new Date(statusDates.DELIVERED + day),
      });
    }
  }
  return id;

  function payment(status: 'FAILED' | 'SUCCEEDED', at: number) {
    const attempt = records.id('payment', `${key}/${status}`);
    batch.add('payment_attempts', {
      id: attempt,
      order_id: id,
      status,
      amount: total,
      currency: 'SYP',
      idempotency_key: seedIdempotencyKey(attempt),
      failure_reason: status === 'FAILED' ? 'SIMULATED_FAILURE' : null,
      created_at: new Date(at),
    });
    const type = status === 'FAILED' ? 'PAYMENT_FAILED' : 'PAYMENT_SUCCEEDED';
    notice(records, batch, customer, at, {
      type,
      eventKey: `${type}:${attempt}`,
      order_id: id,
      payment_attempt_id: attempt,
    });
  }
}

export function catalogOrder(
  records: SeedRecords,
  batch: Batch,
  index: number,
) {
  const { products } = records.config.counts;
  const lineCount =
    index === 0 ? 1 : Math.min(products, 1 + records.random('lines', index, 3));
  const firstProduct =
    index === 0 ? 0 : records.random('line-product', index, products);
  const lines: Line[] = [];
  const status = orderStates[index % orderStates.length];
  for (let position = 0; position < lineCount; position++) {
    const productIndex = (firstProduct + position) % products;
    const product = records.product(productIndex);
    const variant = records.variant(productIndex, 0, product);
    const definition = product.definition.variants[0];
    const quantity =
      1 +
      records.random(
        `quantity-${position}`,
        index,
        Math.min(3, definition.stockQuantity),
      );
    const unitPrice =
      (cents(definition.price) *
        BigInt(80 + records.random(`historic-price-${position}`, index, 20))) /
      100n;
    const unitCost =
      (cents(definition.unitCost) *
        BigInt(75 + records.random(`historic-cost-${position}`, index, 22))) /
      100n;
    lines.push({
      product_variant_id: variant.id,
      quote_id: null,
      title_snapshot: product.row.title,
      material_snapshot: variant.material,
      color_snapshot: variant.color,
      quantity,
      unit_price: money(unitPrice),
      line_total: money(unitPrice * BigInt(quantity)),
      estimated_cost:
        (index + position) % 6 === 0
          ? null
          : money(unitCost * BigInt(quantity)),
      fulfillment_mode: 'IN_STOCK',
      estimated_production_days: null,
    });
  }
  order(records, batch, {
    index,
    key: `catalog/${index}`,
    source: 'CATALOG',
    status,
    customer: records.customer(index, 14),
    created: records.historical('catalog-order', index),
    lines,
  });
}

export function customRequest(
  records: SeedRecords,
  batch: Batch,
  index: number,
) {
  const stateIndex = index % requestStates.length;
  const status = requestStates[stateIndex];
  const quoteStatus =
    status === 'QUOTED' ? quoteStates[stateIndex - 4] : undefined;
  const id = records.id('request', index);
  const customer = records.customer(index, 12);
  const created =
    quoteStatus === 'SENT'
      ? records.asOf - 2 * day
      : records.historical('request', index, 15);
  const title = requestTitles[index % requestTitles.length];
  const quantity = 1 + records.random('request-quantity', index, 8);
  const material = index % 2 === 0 ? 'PETG' : 'PLA';
  const reviewCycle = status === 'UNDER_REVIEW' || stateIndex === 8 ? 1 : 0;
  const reviewedAt = created + (reviewCycle ? 8 : 2) * hour;
  const issueAt = created + day;
  batch.add('custom_requests', {
    id,
    customer_id: customer.id,
    source_request_id: null,
    type: index % 2 === 0 ? 'BROKEN_PART' : 'FROM_IMAGE',
    title,
    description:
      'أحتاج إلى طباعة قطعة بديلة للاستخدام الداخلي وفق الأبعاد المرفقة.',
    quantity,
    preferred_material: index % 3 === 0 ? null : material,
    preferred_color: index % 4 === 0 ? null : 'رمادي',
    measurements_mm:
      index % 5 === 0
        ? null
        : { lengthMm: 25 + (index % 70), widthMm: 16, thicknessMm: 4 },
    status,
    review_cycle: reviewCycle,
    review_note: status === 'NEEDS_INFO' ? 'يرجى قياس قطر فتحة التثبيت.' : null,
    rejection_reason:
      status === 'REJECTED' ? 'القطعة تحتاج إلى مادة غير متاحة حالياً.' : null,
    created_at: new Date(created),
    updated_at: new Date(
      status === 'QUOTED'
        ? issueAt
        : status === 'SUBMITTED'
          ? created
          : reviewedAt + hour,
    ),
  });
  const artwork = records.requestArtwork(index);
  batch.add('request_attachments', {
    id: records.id('attachment', index),
    request_id: id,
    storage_key: records.id('request-media', index, 4),
    original_filename: artwork.filename,
    mime_type: 'image/webp',
    size_bytes: artwork.bytes.length,
    created_at: new Date(created),
  });
  requestNotice('REQUEST_SUBMITTED', created, 0);
  if (status !== 'SUBMITTED') {
    requestNotice('REQUEST_UNDER_REVIEW', created + 2 * hour, 0);
    message(
      0,
      customer,
      'CUSTOMER',
      'هل تكفي القياسات المرفقة لتحديد المقاس؟',
      created + hour,
    );
    message(
      1,
      records.admin,
      'ADMIN',
      'سنراجع موضع التثبيت ونتحقق من الأبعاد.',
      created + 2 * hour,
    );
  } else {
    message(
      0,
      customer,
      'CUSTOMER',
      'أرفقت صورة مرجعية للقطعة المطلوبة.',
      created + hour,
    );
  }
  if (reviewCycle) {
    requestNotice('REQUEST_NEEDS_INFO', created + 4 * hour, 0);
    message(
      2,
      customer,
      'CUSTOMER',
      'أضفت قياس قطر الفتحة وأعدت إرسال الطلب.',
      created + 6 * hour,
    );
    requestNotice('REQUEST_RESUBMITTED', created + 6 * hour, reviewCycle);
    requestNotice('REQUEST_UNDER_REVIEW', reviewedAt, reviewCycle);
  }
  if (status === 'NEEDS_INFO')
    requestNotice('REQUEST_NEEDS_INFO', reviewedAt + hour, reviewCycle);
  if (status === 'REJECTED')
    requestNotice('REQUEST_REJECTED', reviewedAt + hour, reviewCycle);
  if (!quoteStatus) return;

  const quoteId = records.id('quote', index);
  const price = BigInt(
    2_000_000 + records.random('quote-price', index, 5_000_000),
  );
  const total = money(price * BigInt(quantity));
  const cost =
    index % 4 === 0 ? null : money((price * BigInt(quantity) * 55n) / 100n);
  const estimatedDays = 1 + (index % 4);
  const expiresAt = issueAt + 7 * day;
  batch.add('quotes', {
    id: quoteId,
    request_id: id,
    admin_id: records.admin.id,
    quantity,
    material,
    unit_price: money(price),
    total,
    estimated_cost: cost,
    currency: 'SYP',
    estimated_days: estimatedDays,
    notes: 'يشمل العرض طباعة القطعة وفحص الأبعاد.',
    status: quoteStatus,
    expires_at: new Date(expiresAt),
    created_at: new Date(issueAt),
  });
  notice(records, batch, customer, issueAt, {
    type: 'QUOTE_ISSUED',
    eventKey: `QUOTE_ISSUED:${quoteId}`,
    custom_request_id: id,
    quote_id: quoteId,
  });
  if (quoteStatus === 'SENT') return;
  const decisionAt =
    quoteStatus === 'EXPIRED' ? expiresAt + hour : issueAt + hour;
  const orderId =
    quoteStatus === 'ACCEPTED'
      ? order(records, batch, {
          key: `custom/${index}`,
          index,
          source: 'CUSTOM',
          status: orderStates[index % orderStates.length],
          customer,
          created: decisionAt,
          lines: [
            {
              product_variant_id: null,
              quote_id: quoteId,
              title_snapshot: title,
              material_snapshot: material,
              color_snapshot: null,
              quantity,
              unit_price: money(price),
              line_total: total,
              estimated_cost: cost,
              fulfillment_mode: 'MADE_TO_ORDER',
              estimated_production_days: estimatedDays,
            },
          ],
        })
      : undefined;
  const type = `QUOTE_${quoteStatus}` as const;
  notice(records, batch, customer, decisionAt, {
    type,
    eventKey: `${type}:${quoteId}`,
    custom_request_id: id,
    quote_id: quoteId,
    order_id: orderId,
  });

  function requestNotice(
    type: Extract<NotificationType, `REQUEST_${string}`>,
    at: number,
    cycle: number,
  ) {
    notice(records, batch, customer, at, {
      type,
      eventKey: `${type}:${id}:${cycle}`,
      custom_request_id: id,
    });
  }

  function message(
    position: number,
    sender: Account,
    role: 'CUSTOMER' | 'ADMIN',
    text: string,
    at: number,
  ) {
    const key = `${index}/${position}`;
    batch.add('custom_request_messages', {
      id: records.id('message', key),
      custom_request_id: id,
      sender_id: sender.id,
      sender_role: role,
      client_message_id: records.id('client-message', key, 4),
      text,
      created_at: new Date(at),
    });
  }
}
