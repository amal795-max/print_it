import {
  Logger,
  NotFoundException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface.js';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { diskStorage } from 'multer';
import {
  isProductImageMimeType,
  MAX_PRODUCT_IMAGE_BYTES,
} from './product-image-file.js';

export const PRODUCT_IMAGE_UPLOAD_DIR = resolve('.product-image-uploads');

const STORAGE_KEY_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export abstract class ProductImageStorage {
  abstract remove(key: string): Promise<void>;
  abstract resolvePath(key: string): string;
  abstract createMulterOptions(): MulterOptions;
}

export class LocalProductImageStorage implements ProductImageStorage {
  private readonly logger = new Logger(LocalProductImageStorage.name);

  constructor(private readonly directory: string) {}

  /**
   * Multer diskStorage writes directly under this.directory using a UUID filename.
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
        filename: (_request, _file, callback) => {
          callback(null, randomUUID());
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

  async remove(key: string): Promise<void> {
    await unlink(this.path(key)).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
    });
  }

  private path(key: string): string {
    if (!STORAGE_KEY_PATTERN.test(key)) {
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
