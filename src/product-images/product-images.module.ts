import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { Product } from '../products/entities/product.entity.js';
import { S3Bucket } from '../storage/s3-bucket.js';
import { StorageBackend, StorageModule } from '../storage/storage.module.js';
import { ProductImage } from './product-image.entity.js';
import {
  LocalProductImageStorage,
  PRODUCT_IMAGE_UPLOAD_DIR,
  ProductImageStorage,
  S3ProductImageStorage,
} from './product-image.storage.js';
import { ProductImagesController } from './product-images.controller.js';
import { ProductImagesService } from './product-images.service.js';
import { ProductMediaController } from './product-media.controller.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Product, ProductImage]),
    AuthenticationModule,
    StorageModule,
  ],
  controllers: [ProductImagesController, ProductMediaController],
  providers: [
    ProductImagesService,
    {
      provide: ProductImageStorage,
      inject: [StorageBackend],
      useFactory: ({ s3 }: StorageBackend) =>
        s3
          ? new S3ProductImageStorage(
              new S3Bucket(s3.client, s3.productsBucket),
            )
          : new LocalProductImageStorage(PRODUCT_IMAGE_UPLOAD_DIR),
    },
  ],
  exports: [ProductImagesService],
})
export class ProductImagesModule {}
