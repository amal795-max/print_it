import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Not, QueryFailedError } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Product } from '../products/entities/product.entity.js';
import { ProductVariant } from './product-variant.entity.js';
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
    existsBy: ReturnType<typeof vi.fn>;
    createQueryBuilder: ReturnType<typeof vi.fn>;
    manager: { transaction: ReturnType<typeof vi.fn> };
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
      existsBy: vi.fn().mockResolvedValue(false),
      createQueryBuilder: vi.fn().mockReturnValue(specsQuery),
      manager: {
        transaction: vi.fn(async (_isolation, work) =>
          work({
            getRepository: () => variantRepository,
            findOne: productRepository.findOne,
          }),
        ),
      },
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

  it('rejects MADE_TO_ORDER fulfillment mode', async () => {
    await expect(
      service.create(savedProduct.id, {
        sku: 'KNOB-PETG-BLK',
        material: 'PETG',
        color: 'Black',
        fulfillmentMode: 'MADE_TO_ORDER' as 'IN_STOCK',
        stockQuantity: 0,
        estimatedProductionDays: 3,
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

  function mutateActiveVariant(operation: 'delete' | 'deactivate') {
    return operation === 'delete'
      ? service.remove(savedVariant.id)
      : service.update(savedVariant.id, { isActive: false });
  }

  it.each(['delete', 'deactivate'] as const)(
    'rejects %s of the final active variant of a published product',
    async (operation) => {
      productRepository.findOne.mockResolvedValue({
        id: savedProduct.id,
        isActive: true,
      });
      variantRepository.findOne.mockResolvedValue(savedVariant);

      await expect(mutateActiveVariant(operation)).rejects.toMatchObject({
        status: 409,
        message:
          'Cannot remove the last active variant of a published product. Unpublish the product first.',
      });
      expect(variantRepository.manager.transaction).toHaveBeenCalledWith(
        'READ COMMITTED',
        expect.any(Function),
      );
      expect(productRepository.findOne).toHaveBeenCalledWith(Product, {
        where: { id: savedProduct.id },
        lock: { mode: 'pessimistic_write' },
      });
      expect(variantRepository.existsBy).toHaveBeenCalledWith({
        productId: savedProduct.id,
        isActive: true,
        id: Not(savedVariant.id),
      });
      expect(variantRepository.remove).not.toHaveBeenCalled();
      expect(variantRepository.save).not.toHaveBeenCalled();
    },
  );

  it.each(['delete', 'deactivate'] as const)(
    'allows %s when another active variant remains',
    async (operation) => {
      productRepository.findOne.mockResolvedValue({
        id: savedProduct.id,
        isActive: true,
      });
      variantRepository.findOne.mockResolvedValue(
        Object.assign(new ProductVariant(), savedVariant),
      );
      variantRepository.existsBy.mockResolvedValue(true);

      await mutateActiveVariant(operation);

      if (operation === 'delete') {
        expect(variantRepository.remove).toHaveBeenCalledWith(savedVariant);
      } else {
        expect(variantRepository.save).toHaveBeenCalledWith(
          expect.objectContaining({ isActive: false }),
        );
      }
    },
  );

  it.each(['delete', 'deactivate'] as const)(
    'allows %s of the final active variant of a draft product',
    async (operation) => {
      variantRepository.findOne.mockResolvedValue(
        Object.assign(new ProductVariant(), savedVariant),
      );

      await mutateActiveVariant(operation);

      expect(variantRepository.existsBy).not.toHaveBeenCalled();
      if (operation === 'delete') {
        expect(variantRepository.remove).toHaveBeenCalledWith(savedVariant);
      } else {
        expect(variantRepository.save).toHaveBeenCalledWith(
          expect.objectContaining({ isActive: false }),
        );
      }
    },
  );

  it('allows deleting an inactive variant of a published product', async () => {
    productRepository.findOne.mockResolvedValue({
      id: savedProduct.id,
      isActive: true,
    });
    const inactive = Object.assign(new ProductVariant(), savedVariant, {
      isActive: false,
    });
    variantRepository.findOne.mockResolvedValue(inactive);

    await service.remove(inactive.id);

    expect(variantRepository.existsBy).not.toHaveBeenCalled();
    expect(variantRepository.remove).toHaveBeenCalledWith(inactive);
  });

  it('preserves the order-reference conflict when deletion is otherwise allowed', async () => {
    productRepository.findOne.mockResolvedValue({
      id: savedProduct.id,
      isActive: true,
    });
    variantRepository.findOne.mockResolvedValue(savedVariant);
    variantRepository.existsBy.mockResolvedValue(true);
    variantRepository.remove.mockRejectedValue(
      new QueryFailedError(
        'DELETE',
        [savedVariant.id],
        Object.assign(new Error('Foreign key violation'), { code: '23503' }),
      ),
    );

    await expect(service.remove(savedVariant.id)).rejects.toMatchObject({
      status: 409,
      message: 'Variant is referenced by existing orders and cannot be deleted',
    });
  });

  it('re-reads the variant after acquiring the product lock', async () => {
    variantRepository.findOne
      .mockResolvedValueOnce(savedVariant)
      .mockResolvedValueOnce(null);

    await expect(
      service.update(savedVariant.id, { isActive: false }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(variantRepository.save).not.toHaveBeenCalled();
  });
});
