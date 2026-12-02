import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { ProductVariant } from '../catalog/product-variant.entity.js';
import { Product } from '../products/entities/product.entity.js';
import { ProductVariantsController } from './product-variants.controller.js';
import { ProductVariantsService } from './product-variants.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Product, ProductVariant]),
    AuthenticationModule,
  ],
  controllers: [ProductVariantsController],
  providers: [ProductVariantsService],
  exports: [ProductVariantsService],
})
export class ProductVariantsModule {}
