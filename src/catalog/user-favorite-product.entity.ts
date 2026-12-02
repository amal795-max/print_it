import {
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  type Relation,
} from 'typeorm';
import { User } from '../users/user.entity.js';
import { Product } from '../products/entities/product.entity.js';

@Entity('user_favorite_products')
@Index('user_favorite_products_product_idx', ['productId'])
export class UserFavoriteProduct {
  @PrimaryColumn({
    name: 'user_id',
    type: 'uuid',
    primaryKeyConstraintName: 'user_favorite_products_pkey',
  })
  userId!: string;

  @PrimaryColumn({
    name: 'product_id',
    type: 'uuid',
    primaryKeyConstraintName: 'user_favorite_products_pkey',
  })
  productId!: string;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt!: Date;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'user_id',
    foreignKeyConstraintName: 'user_favorite_products_user_id_fkey',
  })
  user!: Relation<User>;

  @ManyToOne(() => Product, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'product_id',
    foreignKeyConstraintName: 'user_favorite_products_product_id_fkey',
  })
  product!: Relation<Product>;
}
