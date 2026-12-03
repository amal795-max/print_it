import {
  Logger,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface.js';
import { randomUUID } from 'node:crypto';
import { constants, mkdirSync } from 'node:fs';
import { open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { diskStorage } from 'multer';
import {
  detectProductImageMimeType,
  isProductImageMimeType,
  MAX_PRODUCT_IMAGE_BYTES,
} from './product-image-file.js';

export const PRODUCT_IMAGE_UPLOAD_DIR = resolve('.product-image-uploads');

const EXTENSION_BY_MIME = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
} as const;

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
  abstract open(key: string): Promise<StoredProductImage>;
  abstract remove(key: string): Promise<void>;
  abstract resolvePath(key: string): string;
  abstract createMulterOptions(): MulterOptions;
}

export class LocalProductImageStorage implements ProductImageStorage {
  private readonly logger = new Logger(LocalProductImageStorage.name);

  constructor(private readonly directory: string) {}

  /**
   * Multer diskStorage writes under this.directory as `{uuid}.{ext}`.
   */
  createMulterOptions(): MulterOptions {
    return {
      storage: diskStorage({
        destination: (_request, _file, callback) => {
          try {
            mkdirSync(this.directory, { recursive: true, mode: 0o700 });
            callback(null, this.directory);
          } catch (error) {
            callback(error as Error, this.directory);
          }
        },
        filename: (_request, file, callback) => {
          const extension = isProductImageMimeType(file.mimetype)
            ? EXTENSION_BY_MIME[file.mimetype]
            : '';
          callback(null, `${randomUUID()}${extension}`);
        },
      }),
      limits: {
        fileSize: MAX_PRODUCT_IMAGE_BYTES + 1,
        files: 1,
        fields: 2,
        fieldSize: 128 * 1024,
        fieldNestingDepth: 0,
      },
      defParamCharset: 'utf8',
      fileFilter: (_request, file, callback) => {
        if (!isProductImageMimeType(file.mimetype)) {
          callback(
            new UnsupportedMediaTypeException(
              'Expected a JPEG, PNG, or WebP image',
            ),
            false,
          );
          return;
        }
        callback(null, true);
      },
    };
  }

  resolvePath(key: string): string {
    return this.path(key);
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
    if (!isProductImageStorageKey(key)) {
      this.logger.warn('Rejected unsafe product image storage key');
      throw new NotFoundException('Product image not found');
    }
    return join(this.directory, key);
  }
}

/** Shared multer options for the Nest FileInterceptor (disk, not memory). */
export const productImageMulterOptions: MulterOptions =
  new LocalProductImageStorage(PRODUCT_IMAGE_UPLOAD_DIR).createMulterOptions();

export function createLocalProductImageStorage(
  directory = PRODUCT_IMAGE_UPLOAD_DIR,
): LocalProductImageStorage {
  return new LocalProductImageStorage(directory);
}
