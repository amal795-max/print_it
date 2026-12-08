import {
  Injectable,
  Logger,
  UnsupportedMediaTypeException,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
} from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface.js';
import type { Request } from 'express';
import { diskStorage } from 'multer';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lastValueFrom, of } from 'rxjs';
import {
  isProductImageMimeType,
  MAX_PRODUCT_IMAGE_BYTES,
} from './product-image-file.js';

const stagingDirectories = new WeakMap<Request, string>();
const extensionByMime = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
} as const;

/** Wraps Multer and the handler so cleanup also covers multipart and pipe errors. */
@Injectable()
export class ProductImageUploadInterceptor implements NestInterceptor {
  private readonly logger = new Logger(ProductImageUploadInterceptor.name);

  async intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest<Request>();
    const directory = await mkdtemp(join(tmpdir(), 'print-it-image-upload-'));
    stagingDirectories.set(request, directory);
    try {
      return of(await lastValueFrom(next.handle()));
    } finally {
      stagingDirectories.delete(request);
      await rm(directory, { recursive: true, force: true }).catch(() => {
        this.logger.warn('Could not remove a product image staging directory');
      });
    }
  }
}

export const productImageMulterOptions: MulterOptions = {
  storage: diskStorage({
    destination: (request, _file, callback) => {
      const directory = stagingDirectories.get(request);
      if (!directory) {
        callback(new Error('Product image staging is unavailable'), '');
        return;
      }
      callback(null, directory);
    },
    filename: (_request, file, callback) => {
      const extension = isProductImageMimeType(file.mimetype)
        ? extensionByMime[file.mimetype]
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
