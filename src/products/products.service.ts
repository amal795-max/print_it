import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, QueryFailedError, Repository } from 'typeorm';
import { Category } from '../catalog/categories/entities/category.entity.js';
import { ProductImagesService } from '../product-images/product-images.service.js';
import { ProductVariantsService } from '../product-variants/product-variants.service.js';
import type {
  AdminProductResponse,
  AdminProductVariantResponse,
} from './admin-product.types.js';
import type { AdminProductsPageDto } from './dto/admin-products-page.dto.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import type { PublicProductsPageDto } from './dto/public-products-page.dto.js';
import { UpdateProductDto } from './dto/update.product.dto.js';
import { Product } from './entities/product.entity.js';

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
    private readonly productImagesService: ProductImagesService,
  ) {}

  /**
   * Creates an unpublished catalog product. Requires a valid active category when categoryId is set.
   */
  async create(
    dto: CreateProductDto,
    productId?: string,
  ): Promise<AdminProductResponse> {
    const title = dto.title.trim();
    const description = dto.description.trim();
    const requestedCategory = dto.categoryId ?? null;
    if (productId) {
      const existing = await this.productRepository.findOneBy({
        id: productId,
      });
      if (existing)
        return this.replayCreate(existing, title, description, requestedCategory);
    }
    const existingProduct = await this.productRepository.findOne({
      where: { title },
    });
    if (existingProduct) {
      if (productId && existingProduct.id === productId)
        return this.replayCreate(
          existingProduct,
          title,
          description,
          requestedCategory,
        );
      throw new ConflictException('Product title is already in use');
    }

    const categoryId = await this.resolveCategoryId(requestedCategory);

    const product = this.productRepository.create({
      ...(productId ? { id: productId } : {}),
      categoryId,
      title,
      description,
      isActive: false,
    });

    if (productId) {
      // save() may update an existing primary key. A keyed create must only insert.
      try {
        await this.productRepository.insert(product);
      } catch (error) {
        if (
          error instanceof QueryFailedError &&
          error.driverError?.code === '23505'
        ) {
          const existing = await this.productRepository.findOneBy({
            id: productId,
          });
          if (existing)
            return this.replayCreate(
              existing,
              title,
              description,
              requestedCategory,
            );
        }
        throw error;
      }
      this.logger.log(`Created product: ${productId}`);
      return this.findOne(productId);
    }

    const saved = await this.productRepository.save(product);
    this.logger.log(`Created product: ${saved.id}`);

    return this.findOne(saved.id);
  }

  private replayCreate(
    existing: Product,
    title: string,
    description: string,
    categoryId: string | null,
  ): Promise<AdminProductResponse> {
    if (
      existing.title !== title ||
      existing.description !== description ||
      existing.categoryId !== categoryId
    ) {
      throw new ConflictException(
        'Idempotency key belongs to a different product',
      );
    }
    return this.findOne(existing.id);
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
      if (dto.isActive && !product.isActive) {
        await this.assertCanPublish(product.id);
      }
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

  async findAll({ page, limit }: AdminProductsPageDto) {
    const [products, total] = await this.productRepository.findAndCount({
      // Page over products before loading their one-to-many relations.
      relationLoadStrategy: 'query',
      relations: { variants: true, images: true },
      order: {
        createdAt: 'DESC',
        id: 'ASC',
      },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      data: products.map((product) => {
        product.variants?.sort(
          (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
        );
        product.images?.sort((a, b) => a.sortOrder - b.sortOrder);
        return this.toAdminProduct(product);
      }),
      pagination: { page, limit, total: total.toFixed(2) },
    };
  }

  /**
   * Public catalog: active products only. No admin unitCost on variants.
   */
  async listPublished({
    page,
    limit,
    categoryId,
    search,
  }: PublicProductsPageDto) {
    const where: Record<string, unknown>[] = [];
    const base: Record<string, unknown> = { isActive: true };
    if (categoryId) base.categoryId = categoryId;

    const term = search?.trim();
    if (term) {
      where.push({ ...base, title: ILike(`%${term}%`) });
      where.push({ ...base, description: ILike(`%${term}%`) });
    } else {
      where.push(base);
    }

    const [products, total] = await this.productRepository.findAndCount({
      where,
      relationLoadStrategy: 'query',
      relations: { variants: true, images: true },
      order: { createdAt: 'DESC', id: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      data: products.map((product) => {
        this.sortProductRelations(product);
        return this.toPublicProduct(product);
      }),
      pagination: { page, limit, total: total.toFixed(2) },
    };
  }

  async getPublished(id: string) {
    const product = await this.productRepository.findOne({
      where: { id, isActive: true },
      relations: { variants: true, images: true },
      order: {
        variants: { createdAt: 'ASC' },
        images: { sortOrder: 'ASC' },
      },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    this.sortProductRelations(product);
    return this.toPublicProduct(product);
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

  private async assertCanPublish(productId: string): Promise<void> {
    const product = await this.productRepository.findOne({
      where: { id: productId },
      relations: { variants: true, images: true },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }

    const hasImage = (product.images ?? []).length > 0;
    const hasActiveVariant = (product.variants ?? []).some(
      (variant) => variant.isActive,
    );
    if (!hasImage || !hasActiveVariant) {
      throw new BadRequestException(
        'Publishing requires at least one image and one active variant',
      );
    }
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
      images: (product.images ?? []).map((image) =>
        this.productImagesService.toAdminImage(image),
      ),
      variants: mappedVariants,
      startingPrice: this.computeStartingPrice(mappedVariants),
    };
  }

  private toPublicProduct(product: Product) {
    const admin = this.toAdminProduct(product);
    const variants = admin.variants
      .filter((variant) => variant.isActive)
      .map(({ unitCost: _unitCost, ...variant }) => variant);

    return {
      id: admin.id,
      categoryId: admin.categoryId,
      title: admin.title,
      description: admin.description,
      isActive: admin.isActive,
      images: admin.images,
      variants,
      startingPrice: this.computeStartingPrice(
        admin.variants.filter((variant) => variant.isActive),
      ),
    };
  }

  private sortProductRelations(product: Product) {
    product.variants?.sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );
    product.images?.sort((a, b) => a.sortOrder - b.sortOrder);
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
