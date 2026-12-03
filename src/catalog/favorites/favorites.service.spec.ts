import { NotFoundException } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProductImagesService } from '../../product-images/product-images.service.js';
import type { ProductVariantsService } from '../../product-variants/product-variants.service.js';
import { Product } from '../../products/entities/product.entity.js';
import { UserFavoriteProduct } from '../user-favorite-product.entity.js';
import { FavoritesService } from './favorites.service.js';

describe('FavoritesService writes', () => {
  const key = { userId: 'owner-id', productId: 'product-id' };
  const findOne = vi.fn();
  const builder = {
    insert: vi.fn().mockReturnThis(),
    values: vi.fn().mockReturnThis(),
    orIgnore: vi.fn().mockReturnThis(),
    execute: vi.fn(),
  };
  const createQueryBuilder = vi.fn(() => builder);
  const manager = {
    getRepository: vi.fn((entity) =>
      entity === Product ? { findOne } : { createQueryBuilder },
    ),
  };
  const repository = {
    manager: {
      transaction: vi.fn((work: (tx: typeof manager) => unknown) =>
        work(manager),
      ),
    },
    delete: vi.fn(),
  };
  const service = new FavoritesService(
    repository as unknown as Repository<UserFavoriteProduct>,
    {} as ProductImagesService,
    {} as ProductVariantsService,
  );

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('locks an active product before inserting the session owner’s key with conflict ignored', async () => {
    findOne.mockResolvedValue({ id: key.productId });
    await service.add(key.userId, key.productId);
    expect(manager.getRepository.mock.calls.map(([entity]) => entity)).toEqual([
      Product,
      UserFavoriteProduct,
    ]);
    expect(findOne).toHaveBeenCalledWith({
      select: { id: true },
      where: { id: key.productId, isActive: true },
      lock: { mode: 'pessimistic_read' },
    });
    expect(builder.values).toHaveBeenCalledWith(key);
    expect(builder.orIgnore).toHaveBeenCalledOnce();
    expect(builder.execute).toHaveBeenCalledOnce();
  });

  it('returns 404 and skips insertion when the product is missing or inactive', async () => {
    findOne.mockResolvedValue(null);
    await expect(service.add(key.userId, key.productId)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(createQueryBuilder).not.toHaveBeenCalled();
  });

  it('removes only the session owner’s record and accepts an already absent pair', async () => {
    repository.delete.mockResolvedValue({ affected: 0 });
    await expect(
      service.remove(key.userId, key.productId),
    ).resolves.toBeUndefined();
    expect(repository.delete).toHaveBeenCalledExactlyOnceWith(key);
  });
});
