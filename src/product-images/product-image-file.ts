import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { open, type FileHandle } from 'node:fs/promises';
import sharp from 'sharp';

export const MAX_PRODUCT_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_DECODED_PIXELS = 40_000_000;
const SIGNATURE_BYTES = 12;

const formats = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;

type ProductImageMimeType = keyof typeof formats;

const jpegSignature = Buffer.from('ffd8ff', 'hex');
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

/** Multer diskStorage file shape used after upload. */
export interface UploadedProductImage {
  path: string;
  filename: string;
  mimetype: string;
  originalname: string;
  size: number;
}

export function isProductImageMimeType(
  value: string,
): value is ProductImageMimeType {
  return Object.hasOwn(formats, value);
}

function matchesSignature(data: Buffer, mimeType: ProductImageMimeType): boolean {
  switch (mimeType) {
    case 'image/jpeg':
      return data.subarray(0, jpegSignature.length).equals(jpegSignature);
    case 'image/png':
      return data.subarray(0, pngSignature.length).equals(pngSignature);
    case 'image/webp':
      return (
        data.toString('latin1', 0, 4) === 'RIFF' &&
        data.toString('latin1', 8, 12) === 'WEBP'
      );
  }
}

function unreadableImage(): UnsupportedMediaTypeException {
  return new UnsupportedMediaTypeException(
    'Image must contain a readable JPEG, PNG, or WebP matching its declared type',
  );
}

async function readSignature(file: FileHandle): Promise<Buffer> {
  const header = Buffer.alloc(SIGNATURE_BYTES);
  const { bytesRead } = await file.read(header, 0, SIGNATURE_BYTES, 0);
  return header.subarray(0, bytesRead);
}

export async function detectProductImageMimeType(file: FileHandle) {
  const header = await readSignature(file);
  return Object.keys(formats).find(
    (type) => isProductImageMimeType(type) && matchesSignature(header, type),
  );
}

/**
 * Validates a multer disk-stored upload without loading the whole file into a Buffer.
 */
export async function validateProductImage(file: UploadedProductImage) {
  const sizeBytes = file.size;
  if (sizeBytes > MAX_PRODUCT_IMAGE_BYTES) {
    throw new PayloadTooLargeException('Each image must be at most 10 MiB');
  }
  if (sizeBytes === 0) {
    throw new BadRequestException('Image must not be empty');
  }
  if (!isProductImageMimeType(file.mimetype)) {
    throw new UnsupportedMediaTypeException(
      'Expected a JPEG, PNG, or WebP image',
    );
  }

  const handle = await open(file.path, 'r');
  const header = await readSignature(handle).finally(() => handle.close());
  if (!matchesSignature(header, file.mimetype)) {
    throw unreadableImage();
  }

  const image = sharp(file.path, {
    animated: true,
    failOn: 'warning',
    limitInputPixels: MAX_DECODED_PIXELS,
  });
  try {
    const { format, width, height } = await image.metadata();
    if (
      format !== formats[file.mimetype] ||
      !width ||
      !height ||
      width * height > MAX_DECODED_PIXELS
    ) {
      throw new Error('Unexpected decoded image format or dimensions');
    }
    await image.stats();
  } catch {
    throw unreadableImage();
  }

  return { storageKey: file.filename };
}
