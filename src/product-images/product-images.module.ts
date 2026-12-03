import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { Product } from '../products/entities/product.entity.js';
import { ProductImage } from './product-image.entity.js';
import {
  createLocalProductImageStorage,
  ProductImageStorage,
} from './product-image.storage.js';
import { ProductImagesController } from './product-images.controller.js';
import { ProductImagesService } from './product-images.service.js';
import { ProductMediaController } from './product-media.controller.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Product, ProductImage]),
    AuthenticationModule,
  ],
  controllers: [ProductImagesController, ProductMediaController],
  providers: [
    ProductImagesService,
    {
      provide: ProductImageStorage,
      useFactory: () => createLocalProductImageStorage(),
    },
  ],
  exports: [ProductImagesService],
})
export class ProductImagesModule {}
