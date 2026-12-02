import {
  Check,
  Column,
  Entity,
  Generated,
  Index,
  JoinColumn,
  ManyToOne,
  OneToOne,
  PrimaryColumn,
  Unique,
  type Relation,
} from 'typeorm';
import {
  ProductVariant,
  type FulfillmentMode,
} from '../product-variants/product-variant.entity.js';
import { Quote } from '../quotes/quote.entity.js';
import type { OrderItemReview } from './order-item-review.entity.js';
import { Order } from './order.entity.js';

@Entity('order_items')
@Index('order_items_order_idx', ['orderId'])
@Check('order_items_quantity_check', 'quantity > 0')
@Check('order_items_unit_price_check', 'unit_price >= 0')
@Check('order_items_line_total_check', 'line_total >= 0')
@Check('order_items_estimated_cost_check', 'estimated_cost >= 0')
@Check(
  'order_items_fulfillment_mode_check',
  "fulfillment_mode IN ('IN_STOCK','MADE_TO_ORDER')",
)
@Check(
  'order_items_estimated_production_days_check',
  'estimated_production_days > 0',
)
@Check(
  'order_item_one_source_ck',
  'num_nonnulls(product_variant_id, quote_id) = 1',
)
@Check('order_item_math_ck', 'line_total = unit_price * quantity')
@Check(
  'custom_made_to_order_ck',
  "quote_id IS NULL OR fulfillment_mode = 'MADE_TO_ORDER'",
)
@Unique('order_variant_once_uq', ['orderId', 'productVariantId'])
export class OrderItem {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'order_items_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'order_id', type: 'uuid' })
  orderId!: string;

  @Column({ name: 'product_variant_id', type: 'uuid', nullable: true })
  productVariantId!: string | null;

  @Column({ name: 'quote_id', type: 'uuid', nullable: true })
  quoteId!: string | null;

  @Column({ name: 'title_snapshot', type: 'varchar', length: 180 })
  titleSnapshot!: string;

  @Column({
    name: 'material_snapshot',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  materialSnapshot!: string | null;

  @Column({
    name: 'color_snapshot',
    type: 'varchar',
    length: 80,
    nullable: true,
  })
  colorSnapshot!: string | null;

  @Column({ type: 'integer' })
  quantity!: number;

  @Column({ name: 'unit_price', type: 'numeric', precision: 12, scale: 2 })
  unitPrice!: string;

  @Column({ name: 'line_total', type: 'numeric', precision: 12, scale: 2 })
  lineTotal!: string;

  @Column({
    name: 'estimated_cost',
    type: 'numeric',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  estimatedCost!: string | null;

  @Column({ name: 'fulfillment_mode', type: 'varchar', length: 20 })
  fulfillmentMode!: FulfillmentMode;

  @Column({
    name: 'estimated_production_days',
    type: 'integer',
    nullable: true,
  })
  estimatedProductionDays!: number | null;

  @ManyToOne(() => Order, (order) => order.items, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'order_id',
    foreignKeyConstraintName: 'order_items_order_id_fkey',
  })
  order!: Relation<Order>;

  @ManyToOne(() => ProductVariant, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'product_variant_id',
    foreignKeyConstraintName: 'order_items_product_variant_id_fkey',
  })
  productVariant!: Relation<ProductVariant> | null;

  @OneToOne(() => Quote, { nullable: true, onDelete: 'RESTRICT' })
  @JoinColumn({
    name: 'quote_id',
    foreignKeyConstraintName: 'order_items_quote_id_fkey',
  })
  quote!: Relation<Quote> | null;

  @OneToOne('OrderItemReview', (review: OrderItemReview) => review.orderItem)
  review!: Relation<OrderItemReview> | null;
}
