import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3ServiceException,
  type S3Client,
} from '@aws-sdk/client-s3';
import {
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { addAbortSignal, Readable } from 'node:stream';

const operationTimeoutMs = 15_000;

export class S3Bucket {
  private readonly logger = new Logger(S3Bucket.name);

  constructor(
    private readonly client: Pick<S3Client, 'send'>,
    private readonly bucket: string,
  ) {}

  async put(
    key: string,
    body: Buffer | Readable,
    mimeType: string,
    sizeBytes: number,
  ) {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: mimeType,
          ContentLength: sizeBytes,
        }),
        { abortSignal: AbortSignal.timeout(operationTimeoutMs) },
      );
    } catch {
      // PUT may have reached the server even if its acknowledgement was lost.
      await this.remove(key).catch(() => {
        this.logger.warn('Could not clean up an unconfirmed object upload');
      });
      throw new ServiceUnavailableException('File storage unavailable');
    }
  }

  async get(key: string, notFoundMessage: string) {
    const signal = AbortSignal.timeout(operationTimeoutMs);
    try {
      const object = await this.client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
        { abortSignal: signal },
      );
      if (!(object.Body instanceof Readable)) {
        throw new Error('Expected a readable object body');
      }
      // The SDK resolves GetObject at the response headers. Keep the same
      // deadline on the body, even when the receiving client is slow.
      const stream = addAbortSignal(signal, object.Body);
      return {
        stream,
        mimeType: object.ContentType,
        sizeBytes: object.ContentLength,
      };
    } catch (error) {
      if (isMissingObject(error)) throw new NotFoundException(notFoundMessage);
      throw new ServiceUnavailableException('File storage unavailable');
    }
  }

  async remove(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
        { abortSignal: AbortSignal.timeout(operationTimeoutMs) },
      );
    } catch (error) {
      if (isMissingObject(error)) return;
      throw new ServiceUnavailableException('File storage unavailable');
    }
  }
}

function isMissingObject(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (error.name === 'NoSuchKey' ||
      (error.name === 'NotFound' && error.$metadata.httpStatusCode === 404))
  );
}
