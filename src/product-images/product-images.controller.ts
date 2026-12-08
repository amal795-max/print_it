import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UnsupportedMediaTypeException,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiConsumes,
  ApiCookieAuth,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { UploadProductImageDto } from './dto/upload-product-image.dto.js';
import type { UploadedProductImage } from './product-image-file.js';
import {
  ProductImageUploadInterceptor,
  productImageMulterOptions,
} from './product-image-upload.interceptor.js';
import { ProductImagesService } from './product-images.service.js';

class MultipartFormGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (
      !context.switchToHttp().getRequest<Request>().is('multipart/form-data')
    ) {
      throw new UnsupportedMediaTypeException('Expected multipart/form-data');
    }
    return true;
  }
}

@ApiTags('Admin - Catalog')
@ApiCookieAuth('SessionCookie')
@ApiSecurity('CsrfToken')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin/products')
export class ProductImagesController {
  constructor(private readonly productImagesService: ProductImagesService) {}

  @Post(':id/images')
  @HttpCode(HttpStatus.CREATED)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload catalog product image' })
  @UseGuards(MultipartFormGuard)
  @UseInterceptors(
    ProductImageUploadInterceptor,
    FileInterceptor('image', productImageMulterOptions),
  )
  upload(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() uploadProductImageDto: UploadProductImageDto,
    @UploadedFile() file: UploadedProductImage | undefined,
  ) {
    return this.productImagesService.upload(id, file, uploadProductImageDto);
  }

  @Delete(':id/images/:imageId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove product image' })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ): Promise<void> {
    await this.productImagesService.remove(id, imageId);
  }
}
