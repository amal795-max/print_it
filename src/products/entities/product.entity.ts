import {
  Column,
  CreateDateColumn,
  Entity,
  Generated,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryColumn,
  UpdateDateColumn,
  type Relation,
} from 'typeorm';
import { Category } from '../../catalog/categories/entities/category.entity.js';
import { ProductImage } from '../../product-images/product-image.entity.js';
import { ProductVariant } from '../../product-variants/product-variant.entity.js';

@Entity('products')
@Index('products_category_idx', ['categoryId'])
export class Product {
  @PrimaryColumn({
    type: 'uuid',
    default: () => 'gen_random_uuid()',
    primaryKeyConstraintName: 'products_pkey',
  })
  @Generated('uuid')
  id!: string;

  @Column({ name: 'category_id', type: 'uuid', nullable: true })
  categoryId!: string | null;

  @Column({ type: 'varchar', length: 180 })
  title!: string;

  @Column({ type: 'text' })
  description!: string;

  @Column({ name: 'is_active', type: 'boolean', default: false })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz',update: false})
  createdAt!: Date;
  
  @UpdateDateColumn({ 
    name: 'updated_at', 
    type: 'timestamptz' 
  })
  updatedAt: Date;

  @ManyToOne(() => Category, (category) => category.products, {
    nullable: true,
    onDelete: 'SET NULL',
  })
  @JoinColumn({
    name: 'category_id',
    foreignKeyConstraintName: 'products_category_id_fkey',
  })
  category!: Relation<Category> | null;

  @OneToMany('ProductVariant', (variant: ProductVariant) => variant.product)
  variants!: Relation<ProductVariant[]>;

  @OneToMany('ProductImage', (image: ProductImage) => image.product)
  images!: Relation<ProductImage[]>;
}
