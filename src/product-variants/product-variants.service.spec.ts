import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductVariant } from '../catalog/product-variant.entity.js';
import type { Product } from '../products/entities/product.entity.js';
import { ProductVariantsService } from './product-variants.service.js';

describe('ProductVariantsService', () => {
  let service: ProductVariantsService;
  let productRepository: {
    findOne: ReturnType<typeof vi.fn>;
  };
  let variantRepository: {
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    createQueryBuilder: ReturnType<typeof vi.fn>;
  };

  const savedProduct = {
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    isActive: false,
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
      findOne: vi.fn().mockResolvedValue(savedProduct),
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
      remove: vi.fn().mockResolvedValue(undefined),
      createQueryBuilder: vi.fn().mockReturnValue(specsQuery),
    };
    service = new ProductVariantsService(
      productRepository as never,
      variantRepository as never,
    );
  });

  it('creates an IN_STOCK variant', async () => {
    const result = await service.create(savedProduct.id, {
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
      }),
    );
    expect(result.sku).toBe('KNOB-PETG-BLK');
  });

  it('rejects IN_STOCK with estimatedProductionDays', async () => {
    await expect(
      service.create(savedProduct.id, {
        sku: 'KNOB-PETG-BLK',
        material: 'PETG',
        color: 'Black',
        fulfillmentMode: 'IN_STOCK',
        estimatedProductionDays: 1,
        price: '150.00',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unknown product', async () => {
    productRepository.findOne.mockResolvedValue(null);

    await expect(
      service.create(savedProduct.id, {
        sku: 'KNOB-PETG-BLK',
        material: 'PETG',
        color: 'Black',
        fulfillmentMode: 'IN_STOCK',
        price: '150.00',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects duplicate SKU', async () => {
    variantRepository.findOne.mockResolvedValue(savedVariant);

    await expect(
      service.create(savedProduct.id, {
        sku: 'KNOB-PETG-BLK',
        material: 'PETG',
        color: 'Black',
        fulfillmentMode: 'IN_STOCK',
        price: '150.00',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('updates a variant and clears estimatedProductionDays for IN_STOCK', async () => {
    variantRepository.findOne.mockResolvedValue({
      ...savedVariant,
      fulfillmentMode: 'MADE_TO_ORDER',
      stockQuantity: 0,
      estimatedProductionDays: 5,
    });
    productRepository.findOne.mockResolvedValue({
      ...savedProduct,
      isActive: true,
    });
    variantRepository.save.mockResolvedValue({
      ...savedVariant,
      fulfillmentMode: 'IN_STOCK',
      stockQuantity: 3,
      estimatedProductionDays: null,
    });

    const result = await service.update(savedVariant.id, {
      fulfillmentMode: 'IN_STOCK',
      stockQuantity: 3,
      estimatedProductionDays: null,
    });

    expect(variantRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        fulfillmentMode: 'IN_STOCK',
        estimatedProductionDays: null,
      }),
    );
    expect(result.fulfillmentMode).toBe('IN_STOCK');
  });

  it('deletes a variant', async () => {
    variantRepository.findOne.mockResolvedValue(savedVariant);

    await service.remove(savedVariant.id);

    expect(variantRepository.remove).toHaveBeenCalledWith(savedVariant);
  });
});
