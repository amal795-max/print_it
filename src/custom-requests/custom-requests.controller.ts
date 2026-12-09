import {
  Body,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UnsupportedMediaTypeException,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import { storedFileResponse } from '../storage/stored-file-response.js';
import { ChatJsonGuard } from './chat-json.guard.js';
import { customRequestIdPipe } from './custom-request-id.pipe.js';
import { CustomRequestMessagesService } from './custom-request-messages.service.js';
import { CustomRequestsService } from './custom-requests.service.js';
import {
  CreateCustomRequestMessageDto,
  CustomRequestMessagesPageDto,
} from './dto/custom-request-message.dto.js';
import {
  CreateCustomRequestDto,
  CustomRequestsPageDto,
  ResubmitCustomRequestDto,
} from './dto/custom-request.dto.js';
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

const attachmentIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException('Attachment not found'),
});

function photoUpload(fieldLimit: number) {
  return FilesInterceptor('photos', MAX_PHOTOS, {
    limits: {
      // Multer rejects at its threshold, so allow the exact maximum.
      fileSize: MAX_PHOTO_BYTES + 1,
      files: MAX_PHOTOS,
      fields: fieldLimit,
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
  });
}

@Controller('custom-requests')
@Roles(UserRole.CUSTOMER)
export class CustomRequestsController {
  constructor(
    private readonly requests: CustomRequestsService,
    private readonly messages: CustomRequestMessagesService,
  ) {}

  @Post()
  @UseGuards(MultipartFormGuard)
  @UseInterceptors(photoUpload(8))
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
    @Param('id', customRequestIdPipe) id: string,
  ) {
    return this.requests.get(customerId, id);
  }

  @Get(':id/messages')
  @Header('Cache-Control', 'private, no-store')
  listMessages(
    @Param('id', customRequestIdPipe) id: string,
    @CurrentUser() user: SessionUser,
    @Query() query: CustomRequestMessagesPageDto,
  ) {
    return this.messages.list(id, user, query);
  }

  @Post(':id/messages')
  @UseGuards(ChatJsonGuard)
  @Header('Cache-Control', 'private, no-store')
  createMessage(
    @Param('id', customRequestIdPipe) id: string,
    @CurrentUser() user: SessionUser,
    @Body() body: CreateCustomRequestMessageDto,
  ) {
    return this.messages.create(id, user, body);
  }

  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  @UseGuards(MultipartFormGuard)
  // Status, four editable text fields, and one removal field per existing photo.
  @UseInterceptors(photoUpload(5 + MAX_PHOTOS))
  resubmit(
    @CurrentUser('id') customerId: string,
    @Param('id', customRequestIdPipe) id: string,
    @Body() body: ResubmitCustomRequestDto,
    @UploadedFiles() files: UploadedPhoto[],
  ) {
    return this.requests.resubmit(customerId, id, body, files ?? []);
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
    return storedFileResponse(stream, mimeType, sizeBytes);
  }
}
