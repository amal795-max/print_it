import {
  Controller,
  Get,
  Header,
  Param,
  Req,
  StreamableFile,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import type { Request } from 'express';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { ProductImagesService } from './product-images.service.js';

@Controller({ path: 'media', version: VERSION_NEUTRAL })
export class ProductMediaController {
  constructor(private readonly productImages: ProductImagesService) {}

  @Get(':key')
  @Header('Cache-Control', 'private, no-store')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @Header('X-Content-Type-Options', 'nosniff')
  async getImage(@Param('key') key: string, @Req() request: Request) {
    const user = request.session?.user;
    const canViewDrafts = Boolean(
      user?.id && user.isVerified && user.role === UserRole.ADMIN,
    );
    const { stream, mimeType, sizeBytes } = await this.productImages.openImage(
      key,
      canViewDrafts,
    );
    return new StreamableFile(stream, { type: mimeType, length: sizeBytes });
  }
}
