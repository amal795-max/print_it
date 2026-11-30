import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import sharp from 'sharp';
import type { AttachmentMimeType } from './request-attachment.entity.js';

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
export const MAX_PHOTOS = 5;
const MAX_DECODED_PIXELS = 40_000_000;

const formats = {
  'image/jpeg': 'jpeg',
  'image/png': 'png',
  'image/webp': 'webp',
} satisfies Record<AttachmentMimeType, string>;

const jpegSignature = Buffer.from('ffd8ff', 'hex');
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');

export interface UploadedPhoto {
  buffer: Buffer;
  mimetype: string;
  originalname: string;
}

export function isPhotoMimeType(value: string): value is AttachmentMimeType {
  return Object.hasOwn(formats, value);
}

function matchesSignature(data: Buffer, mimeType: AttachmentMimeType): boolean {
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

function unreadablePhoto(): UnsupportedMediaTypeException {
  return new UnsupportedMediaTypeException(
    'Photo must contain a readable image matching its declared type',
  );
}

export async function validatePhoto(file: UploadedPhoto) {
  const sizeBytes = file.buffer.length;
  if (sizeBytes > MAX_PHOTO_BYTES) {
    throw new PayloadTooLargeException('Each photo must be at most 10 MiB');
  }
  if (sizeBytes === 0) {
    throw new BadRequestException('Photos must not be empty');
  }
  if (!isPhotoMimeType(file.mimetype)) {
    throw new UnsupportedMediaTypeException(
      'Expected a JPEG, PNG, or WebP image',
    );
  }
  if (!matchesSignature(file.buffer, file.mimetype)) throw unreadablePhoto();

  const image = sharp(file.buffer, {
    animated: true,
    failOn: 'warning',
    limitInputPixels: MAX_DECODED_PIXELS,
  });
  try {
    const { format, width, height } = await image.metadata();
    if (
      format !== formats[file.mimetype] ||
      width * height > MAX_DECODED_PIXELS
    ) {
      throw new Error('Unexpected decoded image format or dimensions');
    }
    // Metadata alone can parse successfully even when pixel data is corrupt.
    await image.stats();
  } catch {
    throw unreadablePhoto();
  }

  return {
    data: file.buffer,
    mimeType: file.mimetype,
    // Store the basename as display metadata only. POSIX basename alone
    // would keep backslashes used as separators by some clients.
    originalFilename:
      Array.from(file.originalname.split(/[\\/]/).pop() ?? '')
        .slice(0, 255)
        .join('') || null,
    sizeBytes: String(sizeBytes),
  };
}
