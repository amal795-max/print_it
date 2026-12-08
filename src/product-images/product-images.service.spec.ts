import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../products/entities/product.entity.js';
import type { ProductImage } from './product-image.entity.js';
import type { ProductImageStorage } from './product-image.storage.js';
import { ProductImagesService } from './product-images.service.js';

describe('ProductImagesService', () => {
  let service: ProductImagesService;
  let productRepository: {
    findOne: ReturnType<typeof vi.fn>;
  };
  let imageRepository: {
    create: ReturnType<typeof vi.fn>;
    manager: { transaction: ReturnType<typeof vi.fn> };
    findOne: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    count: ReturnType<typeof vi.fn>;
    createQueryBuilder: ReturnType<typeof vi.fn>;
  };
  let storage: {
    remove: ReturnType<typeof vi.fn>;
    write: ReturnType<typeof vi.fn>;
  };
  const save = vi.fn();
  let temp: string;
  let pngPath: string;
  let pngFilename: string;

  const savedProduct = {
    id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    isActive: false,
  } as Product;

  const savedImage = {
    id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
    productId: savedProduct.id,
    storageKey: '11111111-1111-4111-8111-111111111111',
    altText: 'Handle',
    sortOrder: 0,
  } as ProductImage;

  beforeEach(async () => {
    temp = await mkdtemp(join(tmpdir(), 'print-it-product-images-svc-'));
    pngFilename = savedImage.storageKey;
    pngPath = join(temp, pngFilename);
    const png = await sharp({
      create: {
        width: 8,
        height: 8,
        channels: 3,
        background: { r: 20, g: 40, b: 60 },
      },
    })
      .png()
      .toBuffer();
    await writeFile(pngPath, png);

    productRepository = {
      findOne: vi.fn().mockResolvedValue(savedProduct),
    };
    const sortQuery = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getRawOne: vi.fn().mockResolvedValue({ max: null }),
    };
    save.mockReset().mockResolvedValue(savedImage);
    imageRepository = {
      create: vi.fn((value) => value),
      manager: { transaction: vi.fn((work) => work({ save })) },
      findOne: vi.fn(),
      remove: vi.fn().mockResolvedValue(undefined),
      count: vi.fn(),
      createQueryBuilder: vi.fn().mockReturnValue(sortQuery),
    };
    storage = {
      remove: vi.fn().mockResolvedValue(undefined),
      write: vi.fn().mockResolvedValue(undefined),
    };
    service = new ProductImagesService(
      productRepository as never,
      imageRepository as never,
      storage as unknown as ProductImageStorage,
    );
  });

  afterEach(async () => {
    await rm(temp, { recursive: true, force: true });
  });

  function diskFile(overrides: Partial<{ size: number }> = {}) {
    return {
      path: pngPath,
      filename: pngFilename,
      mimetype: 'image/png',
      originalname: 'handle.png',
      size: overrides.size ?? 256,
    };
  }

  it('uploads a disk-stored image and returns a public URL', async () => {
    const result = await service.upload(savedProduct.id, diskFile(), {
      altText: 'Handle',
      sortOrder: 0,
    });

    expect(imageRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        productId: savedProduct.id,
        storageKey: savedImage.storageKey,
        altText: 'Handle',
        sortOrder: 0,
      }),
    );
    expect(result).toMatchObject({
      id: savedImage.id,
      url: `/media/${savedImage.storageKey}`,
      altText: 'Handle',
      sortOrder: 0,
    });
  });

  it('rejects missing image file', async () => {
    await expect(
      service.upload(savedProduct.id, undefined, {}),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects unknown products before writing to permanent storage', async () => {
    productRepository.findOne.mockResolvedValue(null);

    await expect(
      service.upload(savedProduct.id, diskFile(), {}),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('removes an uploaded object if the database write fails', async () => {
    const failure = new Error('fixture metadata failure');
    save.mockRejectedValueOnce(failure);
    await expect(service.upload(savedProduct.id, diskFile(), {})).rejects.toBe(
      failure,
    );
    expect(storage.write).toHaveBeenCalledWith(diskFile());
    expect(storage.remove).toHaveBeenCalledWith(pngFilename);
  });

  it('keeps bytes if the database commit acknowledgement is lost', async () => {
    const failure = new Error('fixture commit acknowledgement failure');
    imageRepository.manager.transaction.mockImplementationOnce(async (work) => {
      await work({ save });
      throw failure;
    });
    await expect(service.upload(savedProduct.id, diskFile(), {})).rejects.toBe(
      failure,
    );
    expect(storage.remove).not.toHaveBeenCalled();
  });

  it('does not save metadata when object upload fails', async () => {
    const failure = new Error('fixture storage failure');
    storage.write.mockRejectedValueOnce(failure);
    await expect(service.upload(savedProduct.id, diskFile(), {})).rejects.toBe(
      failure,
    );
    expect(imageRepository.manager.transaction).not.toHaveBeenCalled();
  });

  it('deletes an image for an unpublished product', async () => {
    imageRepository.findOne.mockResolvedValue(savedImage);

    await service.remove(savedProduct.id, savedImage.id);

    expect(imageRepository.remove).toHaveBeenCalledWith(savedImage);
    expect(storage.remove).toHaveBeenCalledWith(savedImage.storageKey);
  });

  it('blocks deleting the last image of an active product', async () => {
    productRepository.findOne.mockResolvedValue({
      ...savedProduct,
      isActive: true,
    });
    imageRepository.findOne.mockResolvedValue(savedImage);
    imageRepository.count.mockResolvedValue(1);

    await expect(
      service.remove(savedProduct.id, savedImage.id),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(imageRepository.remove).not.toHaveBeenCalled();
  });

  it('reports a successful metadata deletion when orphan cleanup fails', async () => {
    imageRepository.findOne.mockResolvedValue(savedImage);
    storage.remove.mockRejectedValueOnce(new Error('fixture cleanup failure'));
    await expect(
      service.remove(savedProduct.id, savedImage.id),
    ).resolves.toBeUndefined();
    expect(imageRepository.remove).toHaveBeenCalledWith(savedImage);
  });
});
