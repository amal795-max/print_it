import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '../../authentication/authentication.module.js';
import { ProductImagesModule } from '../../product-images/product-images.module.js';
import { ProductVariantsModule } from '../../product-variants/product-variants.module.js';
import { UserFavoriteProduct } from '../user-favorite-product.entity.js';
import { FavoritesController } from './favorites.controller.js';
import { FavoritesService } from './favorites.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([UserFavoriteProduct]),
    AuthenticationModule,
    ProductImagesModule,
    ProductVariantsModule,
  ],
  controllers: [FavoritesController],
  providers: [FavoritesService],
})
export class FavoritesModule {}
