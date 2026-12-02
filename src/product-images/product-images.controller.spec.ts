import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ProductImagesController } from './product-images.controller.js';
import type { ProductImagesService } from './product-images.service.js';

describe('ProductImagesController', () => {
  let controller: ProductImagesController;
  let productImagesService: {
    upload: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    productImagesService = {
      upload: vi.fn(),
      remove: vi.fn(),
    };
    controller = new ProductImagesController(
      productImagesService as unknown as ProductImagesService,
    );
  });

  it('delegates upload to ProductImagesService', async () => {
    const productId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const dto = { altText: 'Handle', sortOrder: 0 };
    const file = {
      path: '/tmp/image',
      filename: '11111111-1111-4111-8111-111111111111',
      mimetype: 'image/png',
      originalname: 'handle.png',
      size: 128,
    };
    const created = {
      id: 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',
      url: '/media/key',
      altText: 'Handle',
      sortOrder: 0,
    };
    productImagesService.upload.mockResolvedValue(created);

    await expect(controller.upload(productId, dto, file)).resolves.toEqual(
      created,
    );
    expect(productImagesService.upload).toHaveBeenCalledWith(
      productId,
      file,
      dto,
    );
  });

  it('delegates remove to ProductImagesService', async () => {
    const productId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
    const imageId = 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
    productImagesService.remove.mockResolvedValue(undefined);

    await expect(controller.remove(productId, imageId)).resolves.toBeUndefined();
    expect(productImagesService.remove).toHaveBeenCalledWith(
      productId,
      imageId,
    );
  });
});
