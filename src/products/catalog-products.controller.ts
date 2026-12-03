import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { PublicProductsPageDto } from './dto/public-products-page.dto.js';
import { ProductsService } from './products.service.js';

@Controller('products')
export class CatalogProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=30')
  list(@Query() query: PublicProductsPageDto) {
    return this.productsService.listPublished(query);
  }

  @Get(':id')
  @Header('Cache-Control', 'public, max-age=30')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.productsService.getPublished(id);
  }
}
