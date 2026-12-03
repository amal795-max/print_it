import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { Category } from '../catalog/categories/entities/category.entity.js';
import { ProductImagesModule } from '../product-images/product-images.module.js';
import { ProductVariantsModule } from '../product-variants/product-variants.module.js';
import { CatalogProductsController } from './catalog-products.controller.js';
import { Product } from './entities/product.entity.js';
import { ProductsController } from './products.controller.js';
import { ProductsService } from './products.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Product, Category]),
    AuthenticationModule,
    ProductVariantsModule,
    ProductImagesModule,
  ],
  controllers: [ProductsController, CatalogProductsController],
  providers: [ProductsService],
  exports: [ProductsService],
})
export class ProductsModule {}
