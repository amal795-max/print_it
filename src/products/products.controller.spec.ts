import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductsController } from './products.controller.js';
import type { ProductsService } from './products.service.js';

describe('ProductsController', () => {
  let controller: ProductsController;
  let productsService: {
    create: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    updateProduct: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    productsService = {
      create: vi.fn(),
      findOne: vi.fn(),
      findAll: vi.fn(),
      updateProduct: vi.fn(),
    };
    controller = new ProductsController(
      productsService as unknown as ProductsService,
    );
  });

  it('delegates create to ProductsService', async () => {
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
    expect(productsService.create).toHaveBeenCalledWith(dto, undefined);
  });
});
