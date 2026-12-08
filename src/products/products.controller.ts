import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { AdminProductsPageDto } from './dto/admin-products-page.dto.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { UpdateProductDto } from './dto/update.product.dto.js';

const productIdempotencyKey = new ParseUUIDPipe({ version: '8' });
import { ProductsService } from './products.service.js';

@ApiTags('Admin - Catalog')
@ApiCookieAuth('SessionCookie')
@Controller('admin/products')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Post()
  @ApiSecurity('CsrfToken')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create unpublished catalog product' })
  async create(
    @Body() createProductDto: CreateProductDto,
    @Headers('idempotency-key') key?: string,
  ) {
    const productId =
      key === undefined
        ? undefined
        : await productIdempotencyKey.transform(key, { type: 'custom' });
    return this.productsService.create(
      createProductDto,
      productId?.toLowerCase(),
    );
  }

  @Patch(':id')
  @ApiSecurity('CsrfToken')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Update product' })
  updateProduct(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateProductDto: UpdateProductDto,
  ) {
    return this.productsService.updateProduct(id, updateProductDto);
  }

  @Get()
  @Header('X-Catalog-Product-Idempotency', 'uuid-v8')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'List all products including unpublished' })
  getAll(@Query() query: AdminProductsPageDto) {
    return this.productsService.findAll(query);
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get catalog product by ID' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.productsService.findOne(id);
  }
}
