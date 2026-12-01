import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductsController } from './products.controller.js';
import type { ProductsService } from './products.service.js';

describe('ProductsController', () => {
  let controller: ProductsController;
  let productsService: {
    create: ReturnType<typeof vi.fn>;
    createVariant: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    productsService = {
      create: vi.fn(),
      createVariant: vi.fn(),
      findOne: vi.fn(),
      findAll: vi.fn(),
    };
    controller = new ProductsController(
      productsService as unknown as ProductsService,
    );
  });

  it('delegates create to the service', async () => {
    const dto = {
      categoryId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      title: 'Replacement washer handle',
      description: 'Durable 3D-printed replacement handle',
    };
    const created = {
      id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      ...dto,
      isActive: false,
      images: [],
      variants: [],
      startingPrice: null,
    };
    productsService.create.mockResolvedValue(created);

    await expect(controller.create(dto)).resolves.toEqual(created);
    expect(productsService.create).toHaveBeenCalledWith(dto);
  });

  it('delegates createVariant to the service', async () => {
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
    productsService.createVariant.mockResolvedValue(created);

    await expect(controller.createVariant(productId, dto)).resolves.toEqual(
      created,
    );
    expect(productsService.createVariant).toHaveBeenCalledWith(productId, dto);
  });
});
