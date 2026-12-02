import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import {
  ProductVariant,
  type FulfillmentMode,
} from '../product-variants/product-variant.entity.js';
import type { AdminProductVariantResponse } from './admin-product.types.js';
import { CreateProductVariantDto } from '../product-variants/dto/create-product-variant.dto.js';
import { UpdateProductVariantDto } from '../product-variants/dto/update-product-variant.dto.js';
import { Product } from './entities/product.entity.js';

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
    await this.ensureSkuAvailable(sku);
    await this.ensureSpecsAvailable(product.id, material, color);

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
  async update(id: string,
    dto: UpdateProductVariantDto,
  ): Promise<AdminProductVariantResponse> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('At least one field is required');
    }

    const variant = await this.getVariantEntity(id);
    const product = await this.getProductEntity(variant.productId);

    if (dto.sku !== undefined) {
      const sku = dto.sku.trim();
      await this.ensureSkuAvailable(sku, variant.id);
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
    if (dto.isActive !== undefined) {
      variant.isActive = dto.isActive;
    }

    if (variant.fulfillmentMode === 'IN_STOCK') {
      variant.estimatedProductionDays = null;
    }

    this.assertFulfillmentState({
      fulfillmentMode: variant.fulfillmentMode,
      stockQuantity: variant.stockQuantity,
      estimatedProductionDays: variant.estimatedProductionDays,
    });

    variant.updatedAt = new Date();
    const saved = await this.variantRepository.save(variant);
    this.logger.log(`Updated variant: ${saved.id}`);

    return this.toAdminVariant(saved, product.isActive);
  }

  /**
   * Deletes a variant. Fails with 409 when referenced by order items.
   */
  async remove(id: string): Promise<void> {
    const variant = await this.getVariantEntity(id);

    try {
      await this.variantRepository.remove(variant);
      this.logger.log(`Deleted variant: ${id}`);
    } catch (error) {
      if (this.isForeignKeyViolation(error)) {
        throw new ConflictException(
          'Variant is referenced by existing orders and cannot be deleted',
        );
      }
      throw error;
    }
  }

  toAdminVariant(
    variant: ProductVariant,
    productIsActive: boolean,
  ): AdminProductVariantResponse {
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
      unitCost: variant.unitCost,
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

  private async getVariantEntity(id: string): Promise<ProductVariant> {
    const variant = await this.variantRepository.findOne({ where: { id } });
    if (!variant) {
      throw new NotFoundException('Variant not found');
    }
    return variant;
  }

  private async ensureSkuAvailable(
    sku: string,
    excludeVariantId?: string,
  ): Promise<void> {
    const existingSku = await this.variantRepository.findOne({
      where: { sku },
    });
    if (existingSku && existingSku.id !== excludeVariantId) {
      throw new ConflictException('Variant SKU is already in use');
    }
  }

  private async ensureSpecsAvailable(
    productId: string,
    material: string,
    color: string,
    excludeVariantId?: string,
  ): Promise<void> {
    const existingSpecs = await this.variantRepository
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
    return (
      withCode.code === '23503' || withCode.driverError?.code === '23503'
    );
  }
}
