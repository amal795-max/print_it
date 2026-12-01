import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { CreateProductVariantDto } from './dto/create-product-variant.dto.js';
import { CreateProductDto } from './dto/create-product.dto.js';
import { ProductsService } from './products.service.js';
import { UpdateProductDto } from './dto/update.product.dto.js';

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
  create(@Body() createProductDto: CreateProductDto) {
    return this.productsService.create(createProductDto);
  }

  @Post(':id/variants')
  @ApiSecurity('CsrfToken')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create product variant' })
  createVariant(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() createProductVariantDto: CreateProductVariantDto,
  ) {
    return this.productsService.createVariant(id, createProductVariantDto);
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
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get all catalog products' })
  getAll() {
    return this.productsService.findAll();
  }

  @Get(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Get catalog product by ID' })
  getById(@Param('id', ParseUUIDPipe) id: string) {
    return this.productsService.findOne(id);
  }
}
