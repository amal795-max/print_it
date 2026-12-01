import {
  Body,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  StreamableFile,
  UnsupportedMediaTypeException,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiCookieAuth,
  ApiConsumes,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import {
  CreateCustomRequestDto,
  CustomRequestsPageDto,
} from './custom-request.dto.js';
import { CustomRequestsService } from './custom-requests.service.js';
import {
  isPhotoMimeType,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  type UploadedPhoto,
} from './request-photo.js';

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

const requestIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException('Custom request not found'),
});
const attachmentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException('Attachment not found'),
});

@ApiTags('Custom Requests')
@ApiCookieAuth('SessionCookie')
@Controller('custom-requests')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER)
export class CustomRequestsController {
  constructor(private readonly requests: CustomRequestsService) {}

  @Post()
  @ApiSecurity('CsrfToken')
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Create and submit custom request with photos' })
  @UseGuards(MultipartFormGuard)
  @UseInterceptors(
    FilesInterceptor('photos', MAX_PHOTOS, {
      limits: {
        // Multer rejects at its threshold, so allow the exact maximum.
        fileSize: MAX_PHOTO_BYTES + 1,
        files: MAX_PHOTOS,
        fields: 6,
        fieldSize: 128 * 1024,
        fieldNestingDepth: 0,
      },
      defParamCharset: 'utf8',
      fileFilter: (_request, file, callback) => {
        if (!isPhotoMimeType(file.mimetype)) {
          callback(
            new UnsupportedMediaTypeException(
              'Expected a JPEG, PNG, or WebP image',
            ),
            false,
          );
          return;
        }
        callback(null, true);
      },
    }),
  )
  create(
    @CurrentUser('id') customerId: string,
    @Body() body: CreateCustomRequestDto,
    @UploadedFiles() files: UploadedPhoto[],
  ) {
    return this.requests.create(customerId, body, files ?? []);
  }

  @Get()
  @ApiOperation({ summary: 'List my custom requests' })
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser('id') customerId: string,
    @Query() query: CustomRequestsPageDto,
  ) {
    return this.requests.list(customerId, query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get own custom request' })
  @Header('Cache-Control', 'private, no-store')
  get(
    @CurrentUser('id') customerId: string,
    @Param('id', requestIdPipe) id: string,
  ) {
    return this.requests.get(customerId, id);
  }

  @Get(':id/attachments/:attachmentId/content')
  @Roles(UserRole.CUSTOMER, UserRole.ADMIN)
  @ApiOperation({ summary: 'View private request photo' })
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async getAttachment(
    @CurrentUser() user: SessionUser,
    @Param('id', attachmentIdPipe) id: string,
    @Param('attachmentId', attachmentIdPipe) attachmentId: string,
  ) {
    const { stream, mimeType, sizeBytes } = await this.requests.openAttachment(
      user,
      id,
      attachmentId,
    );
    return new StreamableFile(stream, { type: mimeType, length: sizeBytes });
  }
}
