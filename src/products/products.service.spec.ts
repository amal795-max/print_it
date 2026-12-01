import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductVariant } from '../catalog/product-variant.entity.js';
import type { Product } from './entities/product.entity.js';
import { ProductsService } from './products.service.js';

describe('ProductsService', () => {
  let service: ProductsService;
  let productRepository: {
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    find: ReturnType<typeof vi.fn>;
  };
  let categoryRepository: {
    findOne: ReturnType<typeof vi.fn>;
  };
  let variantRepository: {
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    createQueryBuilder: ReturnType<typeof vi.fn>;
  };

  const savedProduct = {
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    categoryId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    title: 'Replacement washer handle',
    description: 'Durable 3D-printed replacement handle',
    isActive: false,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    variants: [],
    images: [],
  } as Product;

  const savedVariant = {
    id: 'dddddddd-dddd-dddd-dddd-dddddddddddd',
    productId: savedProduct.id,
    sku: 'KNOB-PETG-BLK',
    material: 'PETG',
    color: 'Black',
    price: '150.00',
    unitCost: '80.00',
    currency: 'SYP',
    fulfillmentMode: 'IN_STOCK',
    stockQuantity: 5,
    estimatedProductionDays: null,
    isActive: true,
  } as ProductVariant;

  beforeEach(() => {
    productRepository = {
      create: vi.fn((value) => value),
      save: vi.fn().mockResolvedValue(savedProduct),
      findOne: vi.fn(),
      find: vi.fn(),
    };
    categoryRepository = {
      findOne: vi.fn().mockResolvedValue({
        id: savedProduct.categoryId,
        isActive: true,
      }),
    };
    const specsQuery = {
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      getOne: vi.fn().mockResolvedValue(null),
    };
    variantRepository = {
      create: vi.fn((value) => value),
      save: vi.fn().mockResolvedValue(savedVariant),
      findOne: vi.fn().mockResolvedValue(null),
      createQueryBuilder: vi.fn().mockReturnValue(specsQuery),
    };
    service = new ProductsService(
      productRepository as never,
      categoryRepository as never,
      variantRepository as never,
    );
  });

  it('creates an unpublished product', async () => {
    productRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(savedProduct);

    const result = await service.create({
      categoryId: savedProduct.categoryId!,
      title: 'Replacement washer handle',
      description: 'Durable 3D-printed replacement handle',
    });

    expect(categoryRepository.findOne).toHaveBeenCalledWith({
      where: { id: savedProduct.categoryId },
    });
    expect(productRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        categoryId: savedProduct.categoryId,
        title: 'Replacement washer handle',
        isActive: false,
      }),
    );
    expect(result).toMatchObject({
      id: savedProduct.id,
      categoryId: savedProduct.categoryId,
      images: [],
      variants: [],
      startingPrice: null,
    });
  });

  it('allows omitting categoryId', async () => {
    productRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ ...savedProduct, categoryId: null });

    const result = await service.create({
      title: 'Replacement washer handle',
      description: 'Durable 3D-printed replacement handle',
    });

    expect(categoryRepository.findOne).not.toHaveBeenCalled();
    expect(result.categoryId).toBeNull();
  });

  it('rejects unknown categoryId', async () => {
    productRepository.findOne.mockResolvedValue(null);
    categoryRepository.findOne.mockResolvedValue(null);

    await expect(
      service.create({
        categoryId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
        title: 'Replacement washer handle',
        description: 'Durable 3D-printed replacement handle',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects inactive categoryId', async () => {
    productRepository.findOne.mockResolvedValue(null);
    categoryRepository.findOne.mockResolvedValue({
      id: savedProduct.categoryId,
      isActive: false,
    });

    await expect(
      service.create({
        categoryId: savedProduct.categoryId!,
        title: 'Replacement washer handle',
        description: 'Durable 3D-printed replacement handle',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('clears categoryId on update when null is sent', async () => {
    productRepository.findOne
      .mockResolvedValueOnce(savedProduct)
      .mockResolvedValueOnce({
        ...savedProduct,
        categoryId: null,
        variants: [],
        images: [],
      });

    const result = await service.updateProduct(savedProduct.id, {
      categoryId: null,
    });

    expect(productRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: null }),
    );
    expect(result.categoryId).toBeNull();
  });

  it('creates an IN_STOCK variant', async () => {
    productRepository.findOne.mockResolvedValue(savedProduct);

    const result = await service.createVariant(savedProduct.id, {
      sku: 'KNOB-PETG-BLK',
      material: 'PETG',
      color: 'Black',
      fulfillmentMode: 'IN_STOCK',
      stockQuantity: 5,
      price: '150.00',
      unitCost: '80.00',
    });

    expect(variantRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: savedProduct.id,
        fulfillmentMode: 'IN_STOCK',
        estimatedProductionDays: null,
        stockQuantity: 5,
      }),
    );
    expect(result).toMatchObject({
      id: savedVariant.id,
      sku: 'KNOB-PETG-BLK',
      unitCost: '80.00',
      isAvailable: false,
    });
  });

  it('rejects IN_STOCK with estimatedProductionDays', async () => {
    productRepository.findOne.mockResolvedValue(savedProduct);

    await expect(
      service.createVariant(savedProduct.id, {
        sku: 'KNOB-PETG-BLK',
        material: 'PETG',
        color: 'Black',
        fulfillmentMode: 'IN_STOCK',
        estimatedProductionDays: 1,
        price: '150.00',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects duplicate SKU', async () => {
    productRepository.findOne.mockResolvedValue(savedProduct);
    variantRepository.findOne.mockResolvedValue(savedVariant);

    await expect(
      service.createVariant(savedProduct.id, {
        sku: 'KNOB-PETG-BLK',
        material: 'PETG',
        color: 'Black',
        fulfillmentMode: 'IN_STOCK',
        price: '150.00',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('includes variants and images in product details', async () => {
    productRepository.findOne.mockResolvedValue({
      ...savedProduct,
      isActive: true,
      variants: [savedVariant],
      images: [
        {
          id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
          storageKey: 'catalog/handle.webp',
          altText: 'Handle',
          sortOrder: 0,
        },
      ],
    });

    const result = await service.findOne(savedProduct.id);

    expect(productRepository.findOne).toHaveBeenCalledWith({
      where: { id: savedProduct.id },
      relations: { variants: true, images: true },
      order: {
        variants: { createdAt: 'ASC' },
        images: { sortOrder: 'ASC' },
      },
    });
    expect(result.variants).toHaveLength(1);
    expect(result.variants[0]).toMatchObject({
      sku: 'KNOB-PETG-BLK',
      isAvailable: true,
    });
    expect(result.images).toEqual([
      {
        id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
        url: '/media/catalog/handle.webp',
        altText: 'Handle',
        sortOrder: 0,
      },
    ]);
    expect(result.startingPrice).toBe('150.00');
  });
});
