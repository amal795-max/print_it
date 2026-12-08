import { NotFoundException } from '@nestjs/common';
import { constants } from 'node:fs';
import { copyFile, mkdir, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import type { S3Bucket } from '../storage/s3-bucket.js';
import {
  detectProductImageMimeType,
  isProductImageMimeType,
  MAX_PRODUCT_IMAGE_BYTES,
  type UploadedProductImage,
} from './product-image-file.js';

export const PRODUCT_IMAGE_UPLOAD_DIR = resolve('.product-image-uploads');

/** UUID v4, optionally with a known image extension. */
const STORAGE_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(?:\.(?:jpg|jpeg|png|webp))?$/;

export function isProductImageStorageKey(key: string): boolean {
  return STORAGE_KEY_PATTERN.test(key);
}

export interface StoredProductImage {
  stream: Readable;
  mimeType: string;
  sizeBytes: number;
}

export abstract class ProductImageStorage {
  abstract write(file: UploadedProductImage): Promise<void>;
  abstract open(key: string): Promise<StoredProductImage>;
  abstract remove(key: string): Promise<void>;
}

export class LocalProductImageStorage implements ProductImageStorage {
  constructor(private readonly directory: string) {}

  async write(file: UploadedProductImage): Promise<void> {
    const destination = this.path(file.filename);
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await copyFile(file.path, destination, constants.COPYFILE_EXCL);
  }

  async open(key: string): Promise<StoredProductImage> {
    const file = await open(
      this.path(key),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT' || error.code === 'ELOOP') {
        throw new NotFoundException('Product image not found');
      }
      throw error;
    });

    try {
      const stat = await file.stat();
      if (
        !stat.isFile() ||
        stat.size === 0 ||
        stat.size > MAX_PRODUCT_IMAGE_BYTES
      ) {
        throw new NotFoundException('Product image not found');
      }
      const mimeType = await detectProductImageMimeType(file);
      if (!mimeType) throw new NotFoundException('Product image not found');
      return {
        stream: file.createReadStream({ start: 0 }),
        mimeType,
        sizeBytes: stat.size,
      };
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  async remove(key: string): Promise<void> {
    await unlink(this.path(key)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }

  private path(key: string): string {
    assertImageKey(key);
    return join(this.directory, key);
  }
}

export class S3ProductImageStorage implements ProductImageStorage {
  constructor(private readonly bucket: S3Bucket) {}

  async write(file: UploadedProductImage): Promise<void> {
    assertImageKey(file.filename);
    const handle = await open(file.path, 'r');
    const stream = handle.createReadStream();
    try {
      await this.bucket.put(file.filename, stream, file.mimetype, file.size);
    } finally {
      stream.destroy();
    }
  }

  async open(key: string): Promise<StoredProductImage> {
    assertImageKey(key);
    const { stream, mimeType, sizeBytes } = await this.bucket.get(
      key,
      'Product image not found',
    );
    if (
      !mimeType ||
      !isProductImageMimeType(mimeType) ||
      sizeBytes === undefined ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes < 1 ||
      sizeBytes > MAX_PRODUCT_IMAGE_BYTES
    ) {
      stream.destroy();
      throw new NotFoundException('Product image not found');
    }
    return { stream, mimeType, sizeBytes };
  }

  async remove(key: string): Promise<void> {
    assertImageKey(key);
    await this.bucket.remove(key);
  }
}

function assertImageKey(key: string): void {
  if (!isProductImageStorageKey(key)) {
    throw new NotFoundException('Product image not found');
  }
}
