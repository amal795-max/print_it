import {
  DeleteObjectCommand,
  GetObjectCommand,
  NoSuchKey,
  PutObjectCommand,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { S3AttachmentStorage } from '../custom-requests/attachment-storage.js';
import { S3ProductImageStorage } from '../product-images/product-image.storage.js';
import { S3Bucket } from './s3-bucket.js';
import { StorageBackend } from './storage.module.js';

const key = 'f6ad4f5c-c3cf-4230-adec-9cb48adb7c80';
const png = Buffer.from('89504e470d0a1a0a', 'hex');

describe('S3 object storage', () => {
  const send = vi.fn();
  const products = new S3ProductImageStorage(
    new S3Bucket({ send }, 'products'),
  );
  const attachments = new S3AttachmentStorage(
    new S3Bucket({ send }, 'custom-requests'),
  );

  afterEach(() => {
    send.mockReset();
    vi.restoreAllMocks();
  });

  it('stores and streams private attachments by opaque UUID', async () => {
    send.mockResolvedValueOnce({});
    const stored = await attachments.write(png, 'image/png');
    expect(stored).toMatch(/^[a-f0-9-]{36}$/);
    const [put, putOptions] = send.mock.calls[0];
    expect(put).toBeInstanceOf(PutObjectCommand);
    expect(put.input).toEqual({
      Bucket: 'custom-requests',
      Key: stored,
      ContentLength: png.length,
      ContentType: 'image/png',
      Body: png,
    });
    expect(putOptions.abortSignal).toBeInstanceOf(AbortSignal);

    send.mockResolvedValueOnce({
      Body: Readable.from([png]),
      ContentLength: png.length,
    });
    expect(await buffer(await attachments.open(stored, png.length))).toEqual(
      png,
    );
    expect(send.mock.calls[1][0]).toBeInstanceOf(GetObjectCommand);

    send.mockResolvedValueOnce({});
    await attachments.remove(stored);
    const [remove] = send.mock.calls[2];
    expect(remove).toBeInstanceOf(DeleteObjectCommand);
    expect(remove.input).toMatchObject({
      Bucket: 'custom-requests',
      Key: stored,
    });
  });

  it('streams product bytes and rejects inconsistent metadata', async () => {
    send.mockResolvedValueOnce({
      Body: Readable.from([png]),
      ContentLength: png.length,
      ContentType: 'image/png',
    });
    const result = await products.open(`${key}.png`);
    expect(result).toMatchObject({
      sizeBytes: png.length,
      mimeType: 'image/png',
    });
    expect(await buffer(result.stream)).toEqual(png);
    expect(send.mock.calls[0][0].input).toEqual({
      Bucket: 'products',
      Key: `${key}.png`,
    });

    const invalidType = Readable.from([png]);
    send.mockResolvedValueOnce({
      Body: invalidType,
      ContentLength: png.length,
      ContentType: 'text/html',
    });
    await expect(products.open(key)).rejects.toMatchObject({ status: 404 });
    expect(invalidType.destroyed).toBe(true);

    const unexpectedSize = Readable.from([png]);
    send.mockResolvedValueOnce({
      Body: unexpectedSize,
      ContentLength: png.length - 1,
    });
    await expect(attachments.open(key, png.length)).rejects.toMatchObject({
      status: 404,
    });
    expect(unexpectedSize.destroyed).toBe(true);
  });

  it('rejects unsafe keys before sending a storage command', async () => {
    for (const unsafe of [
      '../private',
      '/absolute',
      `${key}/photo.png`,
      `${key}.html`,
    ]) {
      await expect(products.open(unsafe)).rejects.toMatchObject({
        status: 404,
      });
      await expect(attachments.open(unsafe, png.length)).rejects.toMatchObject({
        status: 404,
      });
      await expect(products.remove(unsafe)).rejects.toMatchObject({
        status: 404,
      });
      await expect(attachments.remove(unsafe)).rejects.toMatchObject({
        status: 404,
      });
    }
    await expect(
      products.write({
        filename: '../other',
        path: 'unused',
        size: png.length,
        mimetype: 'image/png',
        originalname: 'client.png',
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(send).not.toHaveBeenCalled();
  });

  it('distinguishes missing objects from a missing bucket or provider failure', async () => {
    const missing = new NoSuchKey({
      message: 'Fixture object is missing',
      $metadata: { httpStatusCode: 404 },
    });
    send.mockRejectedValueOnce(missing).mockRejectedValueOnce(missing);
    await expect(products.open(key)).rejects.toMatchObject({ status: 404 });
    await expect(products.remove(key)).resolves.toBeUndefined();

    send.mockRejectedValueOnce(
      new S3ServiceException({
        name: 'NoSuchBucket',
        $fault: 'client',
        $metadata: { httpStatusCode: 404 },
        message: 'provider detail',
      }),
    );
    await expect(attachments.open(key, png.length)).rejects.toMatchObject({
      status: 503,
      message: 'File storage unavailable',
    });
  });

  it('attempts an idempotent delete after a failed PUT and sanitizes cleanup failures', async () => {
    send.mockRejectedValue(new Error('private provider response'));
    await expect(attachments.write(png, 'image/png')).rejects.toMatchObject({
      status: 503,
      message: 'File storage unavailable',
      cause: undefined,
    });
    expect(send).toHaveBeenCalledTimes(2);
    const [[put], [remove]] = send.mock.calls;
    expect(remove).toBeInstanceOf(DeleteObjectCommand);
    expect(remove.input).toEqual({
      Bucket: put.input.Bucket,
      Key: put.input.Key,
    });
  });

  it('applies the GET deadline to response headers and the body stream', async () => {
    const deadline = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(deadline.signal);
    send.mockResolvedValueOnce({
      Body: new Readable({ read() {} }),
      ContentLength: png.length,
    });
    const stream = await attachments.open(key, png.length);
    const consumption = buffer(stream);
    deadline.abort();
    await expect(consumption).rejects.toMatchObject({ name: 'AbortError' });
    expect(timeout).toHaveBeenCalledExactlyOnceWith(15_000);
    expect(send.mock.calls[0][1].abortSignal).toBe(deadline.signal);
  });
});

describe('Storage driver configuration', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('defaults to local and validates S3 settings only in S3 mode', () => {
    for (const setting of [
      'STORAGE_DRIVER',
      'S3_ENDPOINT',
      'S3_SECRET_ACCESS_KEY',
    ]) {
      vi.stubEnv(setting, undefined);
    }
    expect(new StorageBackend(new ConfigService()).s3).toBeNull();
    expect(
      new StorageBackend(
        new ConfigService({ STORAGE_DRIVER: 'local', S3_ENDPOINT: 'invalid' }),
      ).s3,
    ).toBeNull();
    expect(
      () =>
        new StorageBackend(new ConfigService({ STORAGE_DRIVER: 'invalid' })),
    ).toThrow('STORAGE_DRIVER');
    expect(
      () => new StorageBackend(new ConfigService({ STORAGE_DRIVER: 's3' })),
    ).toThrow('S3_ENDPOINT');
    expect(
      () =>
        new StorageBackend(
          new ConfigService({
            STORAGE_DRIVER: 's3',
            S3_ENDPOINT: 'https://storage.example.test/storage/v1/s3',
            S3_REGION: 'test',
            S3_ACCESS_KEY_ID: 'fixture-key',
          }),
        ),
    ).toThrow('S3_SECRET_ACCESS_KEY');
  });
});
