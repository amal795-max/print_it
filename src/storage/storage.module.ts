import { S3Client } from '@aws-sdk/client-s3';
import { Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';

@Injectable()
export class StorageBackend implements OnModuleDestroy {
  readonly s3: {
    client: S3Client;
    productsBucket: string;
    attachmentsBucket: string;
  } | null = null;

  constructor(config: ConfigService) {
    const driver = config.get<string>('STORAGE_DRIVER', 'local');
    if (driver === 'local') return;
    if (driver !== 's3') {
      throw new Error('STORAGE_DRIVER must be local or s3');
    }

    function required(name: string, defaultValue?: string): string {
      const value = config.get<string>(name) ?? defaultValue;
      if (!value?.trim()) {
        throw new Error(`${name} is required when STORAGE_DRIVER=s3`);
      }
      return value;
    }

    const endpoint = URL.parse(required('S3_ENDPOINT').trim());
    if (
      !endpoint ||
      !['http:', 'https:'].includes(endpoint.protocol) ||
      (config.get('NODE_ENV') === 'production' &&
        endpoint.protocol !== 'https:') ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    ) {
      throw new Error(
        'S3_ENDPOINT must be an HTTP(S) URL with no credentials, query, or fragment and must use HTTPS in production',
      );
    }
    const productsBucket = required('S3_PRODUCTS_BUCKET', 'products');
    const attachmentsBucket = required(
      'S3_ATTACHMENTS_BUCKET',
      'custom-requests',
    );
    if (
      ![productsBucket, attachmentsBucket].every((bucket) =>
        /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(bucket),
      ) ||
      productsBucket === attachmentsBucket
    ) {
      throw new Error(
        'S3_PRODUCTS_BUCKET and S3_ATTACHMENTS_BUCKET must be distinct bucket names',
      );
    }

    this.s3 = {
      productsBucket,
      attachmentsBucket,
      client: new S3Client({
        endpoint: endpoint.href,
        region: required('S3_REGION').trim(),
        credentials: {
          accessKeyId: required('S3_ACCESS_KEY_ID'),
          secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
        },
        forcePathStyle: true,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
        requestHandler: { connectionTimeout: 3_000 },
        // A streamed PUT cannot be replayed. Each operation has its own deadline.
        maxAttempts: 1,
      }),
    };
  }

  onModuleDestroy() {
    this.s3?.client.destroy();
  }
}

@Module({
  imports: [ConfigModule],
  providers: [StorageBackend],
  exports: [StorageBackend],
})
export class StorageModule {}
