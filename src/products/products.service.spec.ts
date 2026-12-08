import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ILike, QueryFailedError } from 'typeorm';
// @ts-expect-error The standalone Node CLI uses JavaScript modules.
import { catalog } from '../../demo/catalog-data.mjs';
import type { ProductVariant } from '../product-variants/product-variant.entity.js';
import type { ProductImagesService } from '../product-images/product-images.service.js';
import type { ProductVariantsService } from '../product-variants/product-variants.service.js';
import type { Product } from './entities/product.entity.js';
import { ProductsService } from './products.service.js';

describe('ProductsService', () => {
  let service: ProductsService;
  let productRepository: {
    create: ReturnType<typeof vi.fn>;
    save: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    findOneBy: ReturnType<typeof vi.fn>;
    find: ReturnType<typeof vi.fn>;
    findAndCount: ReturnType<typeof vi.fn>;
  };
  let categoryRepository: {
    findOne: ReturnType<typeof vi.fn>;
  };
  let productVariantsService: {
    toAdminVariant: ReturnType<typeof vi.fn>;
  };
  let productImagesService: {
    toAdminImage: ReturnType<typeof vi.fn>;
  };

  const savedProduct: Product = {
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    categoryId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    category: null,
    title: 'Replacement washer handle',
    description: 'Durable 3D-printed replacement handle',
    isActive: false,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    variants: [],
    images: [],
  };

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
      insert: vi.fn(),
      findOne: vi.fn(),
      findOneBy: vi.fn(),
      find: vi.fn(),
      findAndCount: vi.fn(),
    };
    categoryRepository = {
      findOne: vi.fn().mockResolvedValue({
        id: savedProduct.categoryId,
        isActive: true,
      }),
    };
    productVariantsService = {
      toAdminVariant: vi.fn((variant, productIsActive) => ({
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
        isAvailable:
          variant.isActive &&
          productIsActive &&
          variant.fulfillmentMode === 'IN_STOCK' &&
          variant.stockQuantity > 0,
      })),
    };
    productImagesService = {
      toAdminImage: vi.fn((image) => ({
        id: image.id,
        url: `/media/${String(image.storageKey).replace(/^\//, '')}`,
        altText: image.altText,
        sortOrder: image.sortOrder,
      })),
    };
    service = new ProductsService(
      productRepository as never,
      categoryRepository as never,
      productVariantsService as unknown as ProductVariantsService,
      productImagesService as unknown as ProductImagesService,
    );
  });

  it('creates an unpublished product even when the legacy active flag is true', async () => {
    productRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(savedProduct);

    const result = await service.create({
      categoryId: savedProduct.categoryId!,
      title: 'Replacement washer handle',
      description: 'Durable 3D-printed replacement handle',
      isActive: true,
    });

    expect(categoryRepository.findOne).toHaveBeenCalledWith({
      where: { id: savedProduct.categoryId },
    });
    expect(productRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: false }),
    );
    expect(result).toMatchObject({
      id: savedProduct.id,
      isActive: false,
      images: [],
      variants: [],
      startingPrice: null,
    });
  });

  it('inserts a keyed draft and replays it without overwriting existing data', async () => {
    const { categoryId, description, title } = savedProduct;
    const id = '9d217979-9036-84ed-b12c-44f095e89470';
    const draft = { ...savedProduct, id };
    productRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValue(draft);
    productRepository.findOneBy
      .mockResolvedValueOnce(null)
      .mockResolvedValue(draft);

    await expect(
      service.create({ categoryId, description, title }, id),
    ).resolves.toMatchObject({ id });
    await expect(
      service.create({ categoryId, description, title }, id),
    ).resolves.toMatchObject({ id });
    await expect(
      service.create({ categoryId, description, title: 'Different title' }, id),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(productRepository.insert).toHaveBeenCalledExactlyOnceWith({
      id,
      categoryId,
      description,
      title,
      isActive: false,
    });
    expect(productRepository.save).not.toHaveBeenCalled();
  });

  it('recovers a concurrent keyed insert from the primary-key conflict', async () => {
    const { categoryId, description, title } = savedProduct;
    const id = '9d217979-9036-84ed-b12c-44f095e89470';
    const winningDraft = { ...savedProduct, id };
    productRepository.findOneBy
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(winningDraft);
    productRepository.findOne
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(winningDraft);
    productRepository.insert.mockRejectedValueOnce(
      new QueryFailedError(
        'INSERT',
        [],
        Object.assign(new Error('Unique constraint violation'), {
          code: '23505',
        }),
      ),
    );
    await expect(
      service.create({ categoryId, description, title }, id),
    ).resolves.toMatchObject({ id });
    expect(productRepository.save).not.toHaveBeenCalled();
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

  it('rejects duplicate product title', async () => {
    productRepository.findOne.mockResolvedValue(savedProduct);

    await expect(
      service.create({
        title: 'Replacement washer handle',
        description: 'Durable 3D-printed replacement handle',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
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

  it.each([
    { images: [], variants: [savedVariant] },
    {
      images: [{ id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee' }],
      variants: [{ isActive: false }],
    },
  ])(
    'rejects publishing when either prerequisite is missing',
    async (relations) => {
      productRepository.findOne
        .mockResolvedValueOnce(savedProduct)
        .mockResolvedValueOnce(relations);

      await expect(
        service.updateProduct(savedProduct.id, { isActive: true }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(productRepository.save).not.toHaveBeenCalled();
    },
  );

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

    expect(productVariantsService.toAdminVariant).toHaveBeenCalled();
    expect(productImagesService.toAdminImage).toHaveBeenCalled();
    expect(result.variants).toHaveLength(1);
    expect(result.images[0]).toMatchObject({
      url: '/media/catalog/handle.webp',
      altText: 'Handle',
    });
    expect(result.startingPrice).toBe('150.00');
  });

  it('lists only published products without unitCost on variants', async () => {
    productRepository.findAndCount.mockResolvedValue([
      [
        {
          ...savedProduct,
          isActive: true,
          variants: [savedVariant],
          images: [],
        },
      ],
      1,
    ]);

    const result = await service.listPublished({ page: 1, limit: 20 });

    expect(productRepository.findAndCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: [{ isActive: true }],
      }),
    );
    expect(result.pagination).toEqual({ page: 1, limit: 20, total: '1.00' });
    expect(result.data[0].variants[0]).not.toHaveProperty('unitCost');
    expect(result.data[0].startingPrice).toBe('150.00');
  });

  it('hides unpublished products from the public get', async () => {
    productRepository.findOne.mockResolvedValue(null);

    await expect(service.getPublished(savedProduct.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('passes Arabic phrases from the demo copy to published catalog search', async () => {
    const [{ title, description }] = catalog(20) as Pick<
      Product,
      'title' | 'description'
    >[];
    productRepository.findAndCount.mockResolvedValue([
      [Object.assign({}, savedProduct, { title, description, isActive: true })],
      1,
    ]);

    for (const term of ['حامل هاتف', 'متابعة الإشعارات']) {
      expect(`${title} ${description}`).toContain(term);
      const result = await service.listPublished({
        page: 1,
        limit: 20,
        search: ` ${term} `,
      });
      expect(productRepository.findAndCount).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: [
            { isActive: true, title: ILike(`%${term}%`) },
            { isActive: true, description: ILike(`%${term}%`) },
          ],
        }),
      );
      expect(result.data[0]).toMatchObject({ title, description });
    }
  });
});
