import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Category } from '../catalog/categories/entities/category.entity.js';
import { ProductImage } from '../catalog/product-image.entity.js';
import {
  ProductVariant,
  type FulfillmentMode,
} from '../catalog/product-variant.entity.js';
import { CreateProductVariantDto } from './dto/create-product-variant.dto.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { UpdateProductDto } from './dto/update.product.dto.js';
import { Product } from './entities/product.entity.js';

export type AdminProductImageResponse = {
  id: string;
  url: string;
  altText: string | null;
  sortOrder: number;
};

export type AdminProductVariantResponse = {
  id: string;
  productId: string;
  sku: string;
  material: string;
  color: string;
  price: string;
  unitCost: string | null;
  currency: 'SYP';
  fulfillmentMode: FulfillmentMode;
  stockQuantity: number;
  estimatedProductionDays: number | null;
  isActive: boolean;
  isAvailable: boolean;
};

export type AdminProductResponse = {
  id: string;
  categoryId: string | null;
  title: string;
  description: string;
  isActive: boolean;
  images: AdminProductImageResponse[];
  variants: AdminProductVariantResponse[];
  startingPrice: string | null;
};

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    @InjectRepository(ProductVariant)
    private readonly variantRepository: Repository<ProductVariant>,
  ) {}

  /**
   * Creates an unpublished catalog product. Requires a valid active category when categoryId is set.
   */
  async create(dto: CreateProductDto): Promise<AdminProductResponse> {
    const title = dto.title.trim();
    const existingProduct = await this.productRepository.findOne({
      where: { title },
    });
    if (existingProduct) {
      throw new ConflictException('Product title is already in use');
    }

    const categoryId = await this.resolveCategoryId(dto.categoryId ?? null);

    const product = this.productRepository.create({
      categoryId,
      title,
      description: dto.description.trim(),
      isActive: dto.isActive ?? false,
    });

    const saved = await this.productRepository.save(product);
    this.logger.log(`Created product: ${saved.id}`);

    return this.findOne(saved.id);
  }

  async updateProduct(
    id: string,
    dto: UpdateProductDto,
  ): Promise<AdminProductResponse> {
    const product = await this.getProductEntity(id);

    if (dto.categoryId !== undefined) {
      product.categoryId = await this.resolveCategoryId(dto.categoryId);
    }

    if (dto.title !== undefined) {
      const title = dto.title.trim();
      const existingProduct = await this.productRepository.findOne({
        where: { title },
      });
      if (existingProduct && existingProduct.id !== product.id) {
        throw new ConflictException('Product title is already in use');
      }
      product.title = title;
    }

    if (dto.description !== undefined) {
      product.description = dto.description.trim();
    }

    if (dto.isActive !== undefined) {
      product.isActive = dto.isActive;
    }

    await this.productRepository.save(product);
    this.logger.log(`Updated product: ${product.id}`);

    return this.findOne(id);
  }

  /**
   * Creates a product variant. Enforces unique SKU and fulfillment cross-field rules.
   */
  async createVariant(
    productId: string,
    dto: CreateProductVariantDto,
  ): Promise<AdminProductVariantResponse> {
    const product = await this.getProductEntity(productId);
    this.assertFulfillmentRules(dto);

    const sku = dto.sku.trim();
    const material = dto.material.trim();
    const color = dto.color.trim();

    const existingSku = await this.variantRepository.findOne({
      where: { sku },
    });
    if (existingSku) {
      throw new ConflictException('Variant SKU is already in use');
    }

    const existingSpecs = await this.variantRepository
      .createQueryBuilder('variant')
      .where('variant.product_id = :productId', { productId: product.id })
      .andWhere('lower(btrim(variant.material)) = lower(btrim(:material))', {
        material,
      })
      .andWhere('lower(btrim(variant.color)) = lower(btrim(:color))', {
        color,
      })
      .getOne();
    if (existingSpecs) {
      throw new ConflictException(
        'A variant with this material and color already exists for the product',
      );
    }

    const stockQuantity = dto.stockQuantity ?? 0;
    const estimatedProductionDays =
      dto.fulfillmentMode === 'IN_STOCK'
        ? null
        : (dto.estimatedProductionDays ?? null);
    const isActive = dto.isActive ?? true;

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
      isActive,
      updatedAt: new Date(),
    });

    const saved = await this.variantRepository.save(variant);
    this.logger.log(`Created variant: ${saved.id} for product ${product.id}`);

    return this.toAdminVariant(saved, product.isActive);
  }

  /**
   * Product details including variants and images for admin.
   */
  async findOne(id: string): Promise<AdminProductResponse> {
    const product = await this.productRepository.findOne({
      where: { id },
      relations: { variants: true, images: true },
      order: {
        variants: { createdAt: 'ASC' },
        images: { sortOrder: 'ASC' },
      },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    return this.toAdminProduct(product);
  }

  async findAll(): Promise<AdminProductResponse[]> {
    const products = await this.productRepository.find({
      relations: { variants: true, images: true },
      order: {
        createdAt: 'DESC',
        variants: { createdAt: 'ASC' },
        images: { sortOrder: 'ASC' },
      },
    });

    return products.map((product) => this.toAdminProduct(product));
  }

  private async getProductEntity(id: string): Promise<Product> {
    const product = await this.productRepository.findOne({ where: { id } });
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  /**
   * Accepts null to clear category. Requires an existing active category otherwise.
   */
  private async resolveCategoryId(
    categoryId: string | null,
  ): Promise<string | null> {
    if (categoryId === null) {
      return null;
    }

    const category = await this.categoryRepository.findOne({
      where: { id: categoryId },
    });
    if (!category) {
      throw new NotFoundException('Category not found');
    }
    if (!category.isActive) {
      throw new BadRequestException('Category is inactive');
    }
    return category.id;
  }

  private assertFulfillmentRules(dto: CreateProductVariantDto): void {
    const stockQuantity = dto.stockQuantity ?? 0;

    if (dto.fulfillmentMode === 'IN_STOCK') {
      if (dto.estimatedProductionDays != null) {
        throw new BadRequestException(
          'estimatedProductionDays must be omitted or null for IN_STOCK',
        );
      }
      return;
    }

    if (stockQuantity !== 0) {
      throw new BadRequestException(
        'stockQuantity must be 0 for MADE_TO_ORDER',
      );
    }
    if (
      dto.estimatedProductionDays == null ||
      dto.estimatedProductionDays < 1
    ) {
      throw new BadRequestException(
        'estimatedProductionDays is required for MADE_TO_ORDER',
      );
    }
  }

  private toAdminProduct(product: Product): AdminProductResponse {
    const mappedVariants = (product.variants ?? []).map((variant) =>
      this.toAdminVariant(variant, product.isActive),
    );

    return {
      id: product.id,
      categoryId: product.categoryId,
      title: product.title,
      description: product.description,
      isActive: product.isActive,
      images: (product.images ?? []).map((image) => this.toAdminImage(image)),
      variants: mappedVariants,
      startingPrice: this.computeStartingPrice(mappedVariants),
    };
  }

  private toAdminImage(image: ProductImage): AdminProductImageResponse {
    return {
      id: image.id,
      url: this.toPublicMediaUrl(image.storageKey),
      altText: image.altText,
      sortOrder: image.sortOrder,
    };
  }

  private toPublicMediaUrl(storageKey: string): string {
    const key = storageKey.replace(/^\//, '');
    const base = (process.env.PUBLIC_MEDIA_BASE_URL ?? '').replace(/\/$/, '');
    return base ? `${base}/${key}` : `/media/${key}`;
  }

  private toAdminVariant(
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

  private computeStartingPrice(
    variants: AdminProductVariantResponse[],
  ): string | null {
    const prices = variants
      .filter((variant) => variant.isActive && variant.isAvailable)
      .map((variant) => Number(variant.price))
      .filter((price) => Number.isFinite(price));

    if (prices.length === 0) return null;
    return Math.min(...prices).toFixed(2);
  }
}
