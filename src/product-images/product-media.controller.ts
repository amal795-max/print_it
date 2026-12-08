import {
  Controller,
  Get,
  Header,
  Param,
  Req,
  VERSION_NEUTRAL,
} from '@nestjs/common';
import type { Request } from 'express';
import { Public } from '../authentication/public.decorator.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { SessionIdentityService } from '../authentication/session-identity.service.js';
import { storedFileResponse } from '../storage/stored-file-response.js';
import { ProductImagesService } from './product-images.service.js';

@Controller({ path: 'media', version: VERSION_NEUTRAL })
export class ProductMediaController {
  constructor(
    private readonly productImages: ProductImagesService,
    private readonly identities: SessionIdentityService,
  ) {}

  @Get(':key')
  @Public()
  @Header('Cache-Control', 'private, no-store')
  @Header('Cross-Origin-Resource-Policy', 'cross-origin')
  @Header('X-Content-Type-Options', 'nosniff')
  async getImage(@Param('key') key: string, @Req() request: Request) {
    const user = await this.identities.resolve(request);
    const canViewDrafts = Boolean(
      user?.id && user.isVerified && user.role === UserRole.ADMIN,
    );
    const { stream, mimeType, sizeBytes } = await this.productImages.openImage(
      key,
      canViewDrafts,
    );
    return storedFileResponse(stream, mimeType, sizeBytes);
  }
}
