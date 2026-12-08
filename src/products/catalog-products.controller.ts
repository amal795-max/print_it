import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { Public } from '../authentication/public.decorator.js';
import { PublicProductsPageDto } from './dto/public-products-page.dto.js';
import { ProductsService } from './products.service.js';

@Controller('products')
export class CatalogProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @Public()
  @Header('Cache-Control', 'public, max-age=30')
  list(@Query() query: PublicProductsPageDto) {
    return this.productsService.listPublished(query);
  }

  @Get(':id')
  @Public()
  @Header('Cache-Control', 'public, max-age=30')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.productsService.getPublished(id);
  }
}
