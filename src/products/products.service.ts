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
import type {
  AdminProductImageResponse,
  AdminProductResponse,
  AdminProductVariantResponse,
} from './admin-product.types.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { UpdateProductDto } from './dto/update.product.dto.js';
import { Product } from './entities/product.entity.js';
import { ProductVariantsService } from '../product-variants/product-variants.service.js';

export type {
  AdminProductImageResponse,
  AdminProductResponse,
  AdminProductVariantResponse,
} from './admin-product.types.js';

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(Category)
    private readonly categoryRepository: Repository<Category>,
    private readonly productVariantsService: ProductVariantsService,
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

  async updateProduct( id: string , dto: UpdateProductDto ): Promise<AdminProductResponse> {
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
  private async resolveCategoryId(categoryId: string | null,): Promise<string | null> {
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

  private toAdminProduct(product: Product): AdminProductResponse {
    const mappedVariants = (product.variants ?? []).map((variant) =>
      this.productVariantsService.toAdminVariant(variant, product.isActive),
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

  private computeStartingPrice( variants: AdminProductVariantResponse[]): string | null {
    const prices = variants
      .filter((variant) => variant.isActive && variant.isAvailable)
      .map((variant) => Number(variant.price))
      .filter((price) => Number.isFinite(price));

    if (prices.length === 0) return null;
    return Math.min(...prices).toFixed(2);
  }
}
