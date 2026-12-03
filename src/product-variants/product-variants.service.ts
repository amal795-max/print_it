import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, QueryFailedError, Repository } from 'typeorm';
import {
  ProductVariant,
  type FulfillmentMode,
} from './product-variant.entity.js';
import type { AdminProductVariantResponse } from '../products/admin-product.types.js';
import { Product } from '../products/entities/product.entity.js';
import { CreateProductVariantDto } from './dto/create-product-variant.dto.js';
import { UpdateProductVariantDto } from './dto/update-product-variant.dto.js';

type FulfillmentState = {
  fulfillmentMode: FulfillmentMode;
  stockQuantity: number;
  estimatedProductionDays: number | null;
};

@Injectable()
export class ProductVariantsService {
  private readonly logger = new Logger(ProductVariantsService.name);

  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(ProductVariant)
    private readonly variantRepository: Repository<ProductVariant>,
  ) {}

  /**
   * Creates a product variant. Enforces unique SKU and fulfillment cross-field rules.
   */
  async create(
    productId: string,
    dto: CreateProductVariantDto,
  ): Promise<AdminProductVariantResponse> {
    const product = await this.getProductEntity(productId);

    const sku = dto.sku.trim();
    const material = dto.material.trim();
    const color = dto.color.trim();
    const stockQuantity = dto.stockQuantity ?? 0;

    this.assertFulfillmentState({
      fulfillmentMode: dto.fulfillmentMode,
      stockQuantity,
      estimatedProductionDays: dto.estimatedProductionDays ?? null,
    });
    await this.ensureSkuAvailable(this.variantRepository, sku);
    await this.ensureSpecsAvailable(
      this.variantRepository,
      product.id,
      material,
      color,
    );

    const estimatedProductionDays =
      dto.fulfillmentMode === 'IN_STOCK'
        ? null
        : (dto.estimatedProductionDays ?? null);

    const variant = this.variantRepository.create({
      productId: product.id,
      sku,
      material,
      color,
      price: dto.price,
      unitCost: dto.unitCost ?? null,
      currency: 'SYP',
      fulfillmentMode: dto.fulfillmentMode,
      stockQuantity,
      estimatedProductionDays,
      isActive: dto.isActive ?? true,
      updatedAt: new Date(),
    });

    const saved = await this.variantRepository.save(variant);
    this.logger.log(`Created variant: ${saved.id} for product ${product.id}`);

    return this.toAdminVariant(saved, product.isActive);
  }

  /**
   * Partially updates a variant. Re-validates fulfillment rules on the merged state.
   */
  async update(
    id: string,
    dto: UpdateProductVariantDto,
  ): Promise<AdminProductVariantResponse> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('At least one field is required');
    }

    const result = await this.withProductLock(
      id,
      (variants, product, variant) =>
        this.updateVariant(variants, product, variant, dto),
    );
    this.logger.log(`Updated variant: ${result.id}`);
    return result;
  }

  private async updateVariant(
    variants: Repository<ProductVariant>,
    product: Product,
    variant: ProductVariant,
    dto: UpdateProductVariantDto,
  ): Promise<AdminProductVariantResponse> {
    if (dto.sku !== undefined) {
      const sku = dto.sku.trim();
      await this.ensureSkuAvailable(variants, sku, variant.id);
      variant.sku = sku;
    }

    if (dto.material !== undefined) {
      variant.material = dto.material.trim();
    }
    if (dto.color !== undefined) {
      variant.color = dto.color.trim();
    }
    if (dto.material !== undefined || dto.color !== undefined) {
      await this.ensureSpecsAvailable(
        variants,
        variant.productId,
        variant.material,
        variant.color,
        variant.id,
      );
    }

    if (dto.fulfillmentMode !== undefined) {
      variant.fulfillmentMode = dto.fulfillmentMode;
    }
    if (dto.stockQuantity !== undefined) {
      variant.stockQuantity = dto.stockQuantity;
    }
    if (dto.estimatedProductionDays !== undefined) {
      variant.estimatedProductionDays = dto.estimatedProductionDays;
    }
    if (dto.price !== undefined) {
      variant.price = dto.price;
    }
    if (dto.unitCost !== undefined) {
      variant.unitCost = dto.unitCost;
    }
    if (variant.fulfillmentMode === 'IN_STOCK') {
      variant.estimatedProductionDays = null;
    }

    this.assertFulfillmentState({
      fulfillmentMode: variant.fulfillmentMode,
      stockQuantity: variant.stockQuantity,
      estimatedProductionDays: variant.estimatedProductionDays,
    });
    if (dto.isActive === false) {
      await this.assertCanRemoveActiveVariant(variants, product, variant);
    }
    if (dto.isActive !== undefined) {
      variant.isActive = dto.isActive;
    }

    variant.updatedAt = new Date();
    const saved = await variants.save(variant);
    return this.toAdminVariant(saved, product.isActive);
  }

  /**
   * Deletes a variant. Fails with 409 when referenced by order items.
   */
  async remove(id: string): Promise<void> {
    try {
      await this.withProductLock(id, async (variants, product, variant) => {
        await this.assertCanRemoveActiveVariant(variants, product, variant);
        await variants.remove(variant);
      });
    } catch (error) {
      if (this.isForeignKeyViolation(error)) {
        throw new ConflictException(
          'Variant is referenced by existing orders and cannot be deleted',
        );
      }
      throw error;
    }
    this.logger.log(`Deleted variant: ${id}`);
  }

  toAdminVariant(
    variant: ProductVariant,
    productIsActive: boolean,
  ): AdminProductVariantResponse {
    return {
      ...this.toPublicVariant(variant, productIsActive),
      unitCost: variant.unitCost,
    };
  }

  toPublicVariant(
    variant: ProductVariant,
    productIsActive: boolean,
  ): Omit<AdminProductVariantResponse, 'unitCost'> {
    const isAvailable =
      variant.isActive &&
      productIsActive &&
      (variant.fulfillmentMode === 'MADE_TO_ORDER' ||
        variant.stockQuantity > 0);

    return {
      id: variant.id,
      productId: variant.productId,
      sku: variant.sku,
      material: variant.material,
      color: variant.color,
      price: variant.price,
      currency: variant.currency,
      fulfillmentMode: variant.fulfillmentMode,
      stockQuantity: variant.stockQuantity,
      estimatedProductionDays: variant.estimatedProductionDays,
      isActive: variant.isActive,
      isAvailable,
    };
  }

  private async getProductEntity(id: string): Promise<Product> {
    const product = await this.productRepository.findOne({ where: { id } });
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  private async withProductLock<T>(
    id: string,
    mutate: (
      variants: Repository<ProductVariant>,
      product: Product,
      variant: ProductVariant,
    ) => Promise<T>,
  ): Promise<T> {
    return this.variantRepository.manager.transaction(
      'READ COMMITTED',
      async (manager) => {
        const variants = manager.getRepository(ProductVariant);
        const { productId } = await this.getVariantEntity(variants, id);
        const product = await manager.findOne(Product, {
          where: { id: productId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!product) throw new NotFoundException('Product not found');

        // Another mutation may have changed or deleted this variant while the lock was pending.
        const variant = await this.getVariantEntity(variants, id);
        return mutate(variants, product, variant);
      },
    );
  }

  private async assertCanRemoveActiveVariant(
    variants: Repository<ProductVariant>,
    product: Product,
    variant: ProductVariant,
  ): Promise<void> {
    if (!product.isActive || !variant.isActive) return;

    const hasOtherActiveVariant = await variants.existsBy({
      productId: product.id,
      isActive: true,
      id: Not(variant.id),
    });
    if (!hasOtherActiveVariant) {
      throw new ConflictException(
        'Cannot remove the last active variant of a published product. Unpublish the product first.',
      );
    }
  }

  private async getVariantEntity(
    variants: Repository<ProductVariant>,
    id: string,
  ): Promise<ProductVariant> {
    const variant = await variants.findOne({ where: { id } });
    if (!variant) {
      throw new NotFoundException('Variant not found');
    }
    return variant;
  }

  private async ensureSkuAvailable(
    variants: Repository<ProductVariant>,
    sku: string,
    excludeVariantId?: string,
  ): Promise<void> {
    const existingSku = await variants.findOne({
      where: { sku },
    });
    if (existingSku && existingSku.id !== excludeVariantId) {
      throw new ConflictException('Variant SKU is already in use');
    }
  }

  private async ensureSpecsAvailable(
    variants: Repository<ProductVariant>,
    productId: string,
    material: string,
    color: string,
    excludeVariantId?: string,
  ): Promise<void> {
    const existingSpecs = await variants
      .createQueryBuilder('variant')
      .where('variant.product_id = :productId', { productId })
      .andWhere('lower(btrim(variant.material)) = lower(btrim(:material))', {
        material,
      })
      .andWhere('lower(btrim(variant.color)) = lower(btrim(:color))', {
        color,
      })
      .getOne();
    if (existingSpecs && existingSpecs.id !== excludeVariantId) {
      throw new ConflictException(
        'A variant with this material and color already exists for the product',
      );
    }
  }

  private assertFulfillmentState(state: FulfillmentState): void {
    if (state.fulfillmentMode === 'IN_STOCK') {
      if (state.estimatedProductionDays != null) {
        throw new BadRequestException(
          'estimatedProductionDays must be omitted or null for IN_STOCK',
        );
      }
      return;
    }

    if (state.stockQuantity !== 0) {
      throw new BadRequestException(
        'stockQuantity must be 0 for MADE_TO_ORDER',
      );
    }
    if (
      state.estimatedProductionDays == null ||
      state.estimatedProductionDays < 1
    ) {
      throw new BadRequestException(
        'estimatedProductionDays is required for MADE_TO_ORDER',
      );
    }
  }

  private isForeignKeyViolation(error: unknown): boolean {
    if (!(error instanceof QueryFailedError)) {
      return false;
    }
    const withCode = error as QueryFailedError & {
      code?: string;
      driverError?: { code?: string };
    };
    return withCode.code === '23503' || withCode.driverError?.code === '23503';
  }
}
