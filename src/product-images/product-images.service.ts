import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AdminProductImageResponse } from '../products/admin-product.types.js';
import { Product } from '../products/entities/product.entity.js';
import type { UploadProductImageDto } from './dto/upload-product-image.dto.js';
import { ProductImage } from './product-image.entity.js';
import {
  validateProductImage,
  type UploadedProductImage,
} from './product-image-file.js';
import {
  isProductImageStorageKey,
  ProductImageStorage,
  type StoredProductImage,
} from './product-image.storage.js';

@Injectable()
export class ProductImagesService {
  private readonly logger = new Logger(ProductImagesService.name);

  constructor(
    @InjectRepository(Product)
    private readonly productRepository: Repository<Product>,
    @InjectRepository(ProductImage)
    private readonly imageRepository: Repository<ProductImage>,
    private readonly storage: ProductImageStorage,
  ) {}

  async upload(
    productId: string,
    file: UploadedProductImage | undefined,
    dto: UploadProductImageDto,
  ): Promise<AdminProductImageResponse> {
    if (!file?.filename || !file.path) {
      throw new BadRequestException('Image file is required');
    }

    const product = await this.getProductEntity(productId);
    const { storageKey } = await validateProductImage(file);
    const sortOrder = dto.sortOrder ?? (await this.nextSortOrder(product.id));
    const altText = dto.altText?.trim() || null;
    const image = this.imageRepository.create({
      productId: product.id,
      storageKey,
      altText,
      sortOrder,
    });

    await this.storage.write(file);
    let awaitingCommit = false;
    let saved: ProductImage;
    try {
      saved = await this.imageRepository.manager.transaction(
        async (manager) => {
          const row = await manager.save(ProductImage, image);
          awaitingCommit = true;
          return row;
        },
      );
    } catch (error) {
      if (awaitingCommit) {
        this.logger.warn(
          'Kept product image because the commit outcome is unknown',
        );
      } else {
        await this.storage.remove(storageKey).catch(() => {
          this.logger.warn(
            `Could not clean up orphaned product image file ${storageKey}`,
          );
        });
      }
      throw error;
    }
    this.logger.log(`Uploaded image: ${saved.id} for product ${product.id}`);
    return this.toAdminImage(saved);
  }

  /**
   * Removes a product image. Blocks removing the last image of an active product.
   */
  async remove(productId: string, imageId: string): Promise<void> {
    const product = await this.getProductEntity(productId);
    const image = await this.imageRepository.findOne({
      where: { id: imageId, productId: product.id },
    });
    if (!image) {
      throw new NotFoundException('Product image not found');
    }

    if (product.isActive) {
      const imageCount = await this.imageRepository.count({
        where: { productId: product.id },
      });
      if (imageCount <= 1) {
        throw new ConflictException(
          'Cannot remove the last image of an active published product',
        );
      }
    }

    await this.imageRepository.remove(image);
    await this.storage.remove(image.storageKey).catch(() => {
      this.logger.warn(
        `Could not delete product image file ${image.storageKey}`,
      );
    });
    this.logger.log(`Deleted image: ${imageId} from product ${productId}`);
  }

  async openImage(
    storageKey: string,
    canViewDrafts: boolean,
  ): Promise<StoredProductImage> {
    if (!isProductImageStorageKey(storageKey)) {
      throw new NotFoundException('Product image not found');
    }
    const image = await this.imageRepository.findOne({
      where: { storageKey },
      relations: { product: true },
    });
    if (!image?.product || (!image.product.isActive && !canViewDrafts)) {
      throw new NotFoundException('Product image not found');
    }

    return this.storage.open(image.storageKey);
  }

  toAdminImage(image: ProductImage): AdminProductImageResponse {
    return {
      id: image.id,
      url: this.toPublicMediaUrl(image.storageKey),
      altText: image.altText,
      sortOrder: image.sortOrder,
    };
  }

  private async getProductEntity(id: string): Promise<Product> {
    const product = await this.productRepository.findOne({ where: { id } });
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    return product;
  }

  private async nextSortOrder(productId: string): Promise<number> {
    const result = await this.imageRepository
      .createQueryBuilder('image')
      .select('MAX(image.sort_order)', 'max')
      .where('image.product_id = :productId', { productId })
      .getRawOne<{ max: string | number | null }>();

    const max =
      result?.max === null || result?.max === undefined
        ? -1
        : Number(result.max);
    return Number.isFinite(max) ? max + 1 : 0;
  }

  private toPublicMediaUrl(storageKey: string): string {
    const key = storageKey.replace(/^\//, '');
    const base = (process.env.PUBLIC_MEDIA_BASE_URL ?? '').replace(/\/$/, '');
    return base ? `${base}/${key}` : `/media/${key}`;
  }
}
