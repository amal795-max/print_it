import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductVariantsController } from './product-variants.controller.js';
import type { ProductVariantsService } from './product-variants.service.js';

describe('ProductVariantsController', () => {
  let controller: ProductVariantsController;
  let productVariantsService: {
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    productVariantsService = {
      create: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
    };
    controller = new ProductVariantsController(
      productVariantsService as unknown as ProductVariantsService,
    );
  });

  it('delegates create to ProductVariantsService', async () => {
    const productId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const dto = {
      sku: 'KNOB-PETG-BLK',
      material: 'PETG',
      color: 'Black',
      fulfillmentMode: 'IN_STOCK' as const,
      stockQuantity: 5,
      price: '150.00',
      unitCost: '80.00',
    };
    const created = { id: 'dddddddd-dddd-dddd-dddd-dddddddddddd', ...dto };
    productVariantsService.create.mockResolvedValue(created);

    await expect(controller.create(productId, dto)).resolves.toEqual(created);
    expect(productVariantsService.create).toHaveBeenCalledWith(productId, dto);
  });

  it('delegates update to ProductVariantsService', async () => {
    const id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    const dto = { isActive: false };
    const updated = { id, isActive: false };
    productVariantsService.update.mockResolvedValue(updated);

    await expect(controller.update(id, dto)).resolves.toEqual(updated);
    expect(productVariantsService.update).toHaveBeenCalledWith(id, dto);
  });

  it('delegates remove to ProductVariantsService', async () => {
    const id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
    productVariantsService.remove.mockResolvedValue(undefined);

    await expect(controller.remove(id)).resolves.toBeUndefined();
    expect(productVariantsService.remove).toHaveBeenCalledWith(id);
  });
});
