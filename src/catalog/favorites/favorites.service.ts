import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ProductImagesService } from '../../product-images/product-images.service.js';
import { ProductVariantsService } from '../../product-variants/product-variants.service.js';
import { Product } from '../../products/entities/product.entity.js';
import { UserFavoriteProduct } from '../user-favorite-product.entity.js';

@Injectable()
export class FavoritesService {
  constructor(
    @InjectRepository(UserFavoriteProduct)
    private readonly favorites: Repository<UserFavoriteProduct>,
    private readonly images: ProductImagesService,
    private readonly variants: ProductVariantsService,
  ) {}

  async list(userId: string, page: number, limit: number) {
    // Keep the count and page on the same snapshot during catalog or favorite writes.
    return this.favorites.manager.transaction(
      'REPEATABLE READ',
      async (manager) => {
        const query = manager
          .getRepository(UserFavoriteProduct)
          .createQueryBuilder('favorite')
          .innerJoinAndSelect(
            'favorite.product',
            'product',
            'product.isActive = true',
          )
          .where('favorite.userId = :userId', { userId });
        const total = await query.getCount();
        const pagination = { page, limit, total };
        if (page > Math.ceil(total / limit)) return { data: [], pagination };

        const favorites = await query
          .leftJoinAndSelect('product.images', 'image')
          .leftJoinAndSelect('product.variants', 'variant')
          .orderBy('favorite.createdAt', 'DESC')
          .addOrderBy('favorite.productId', 'ASC')
          .skip((page - 1) * limit)
          .take(limit)
          .getMany();
        return {
          data: favorites.map(({ product }) => this.toPublicProduct(product)),
          pagination,
        };
      },
    );
  }

  async add(userId: string, productId: string): Promise<void> {
    await this.favorites.manager.transaction(async (manager) => {
      // Share the product lock with other PUTs and serialize with visibility changes.
      const product = await manager.getRepository(Product).findOne({
        select: { id: true },
        where: { id: productId, isActive: true },
        lock: { mode: 'pessimistic_read' },
      });
      if (!product) throw new NotFoundException('Product not found');

      await manager
        .getRepository(UserFavoriteProduct)
        .createQueryBuilder()
        .insert()
        .values({ userId, productId })
        .orIgnore()
        .execute();
    });
  }

  async remove(userId: string, productId: string): Promise<void> {
    await this.favorites.delete({ userId, productId });
  }

  private toPublicProduct(product: Product) {
    const images = product.images
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))
      .map((image) => this.images.toAdminImage(image));
    const variants = product.variants
      .sort(
        (a, b) =>
          a.createdAt.getTime() - b.createdAt.getTime() ||
          a.id.localeCompare(b.id),
      )
      .map((variant) =>
        this.variants.toPublicVariant(variant, product.isActive),
      );
    let startingPrice: string | null = null;
    for (const { isAvailable, price } of variants) {
      if (
        isAvailable &&
        (startingPrice === null ||
          BigInt(price.replace('.', '')) <
            BigInt(startingPrice.replace('.', '')))
      ) {
        startingPrice = price;
      }
    }

    return {
      id: product.id,
      categoryId: product.categoryId,
      title: product.title,
      description: product.description,
      isActive: product.isActive,
      images,
      variants,
      startingPrice,
    };
  }
}
