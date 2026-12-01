import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  type Relation,
} from 'typeorm';
import { Product } from '../products/entities/product.entity.js';

export type FulfillmentMode = 'IN_STOCK' | 'MADE_TO_ORDER';

@Entity('product_variants')
@Unique('product_variants_sku_key', ['sku'])
@Index('product_variant_specs_uq', { synchronize: false })
@Index('product_variants_product_idx', ['productId'])
@Check('product_variants_price_check', 'price >= 0')
@Check('product_variants_unit_cost_check', 'unit_cost >= 0')
@Check('product_variants_currency_check', "currency = 'SYP'")
@Check(
  'product_variants_fulfillment_mode_check',
  "fulfillment_mode IN ('IN_STOCK','MADE_TO_ORDER')",
)
@Check('product_variants_stock_quantity_check', 'stock_quantity >= 0')
@Check(
  'product_variants_estimated_production_days_check',
  'estimated_production_days > 0',
)
@Check(
  'variant_mode_stock_ck',
  `
  (fulfillment_mode = 'IN_STOCK' AND estimated_production_days IS NULL)
  OR (fulfillment_mode = 'MADE_TO_ORDER' AND stock_quantity = 0 AND estimated_production_days IS NOT NULL)
`,
)
export class ProductVariant {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'product_variants_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'product_id', type: 'uuid' })
  productId!: string;

  @Column({ type: 'varchar', length: 80 })
  sku!: string;

  @Column({ type: 'varchar', length: 80 })
  material!: string;

  @Column({ type: 'varchar', length: 80 })
  color!: string;

  @Column({ type: 'numeric', precision: 12, scale: 2 })
  price!: string;

  @Column({
    name: 'unit_cost',
    type: 'numeric',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  unitCost!: string | null;

  @Column({ type: 'char', length: 3, default: 'SYP' })
  currency!: 'SYP';

  @Column({ name: 'fulfillment_mode', type: 'varchar', length: 20 })
  fulfillmentMode!: FulfillmentMode;

  @Column({ name: 'stock_quantity', type: 'integer', default: 0 })
  stockQuantity!: number;

  @Column({
    name: 'estimated_production_days',
    type: 'integer',
    nullable: true,
  })
  estimatedProductionDays!: number | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @Column({ name: 'updated_at', type: 'timestamptz', default: () => 'now()' })
  updatedAt!: Date;

  @ManyToOne(() => Product, (product) => product.variants, {
    nullable: false,
    onDelete: 'RESTRICT',
  })
  @JoinColumn({
    name: 'product_id',
    foreignKeyConstraintName: 'product_variants_product_id_fkey',
  })
  product!: Relation<Product>;
}
