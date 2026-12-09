import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import { ChatJsonGuard } from './chat-json.guard.js';
import { customRequestIdPipe } from './custom-request-id.pipe.js';
import { CustomRequestMessagesService } from './custom-request-messages.service.js';
import { CustomRequestsService } from './custom-requests.service.js';
import {
  AdminCustomRequestsPageDto,
  AdminReviewCustomRequestDto,
} from './dto/admin-custom-request.dto.js';
import {
  CreateCustomRequestMessageDto,
  CustomRequestMessagesPageDto,
} from './dto/custom-request-message.dto.js';

@Controller('admin/custom-requests')
@Roles(UserRole.ADMIN)
export class AdminCustomRequestsController {
  constructor(
    private readonly requests: CustomRequestsService,
    private readonly messages: CustomRequestMessagesService,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Query() query: AdminCustomRequestsPageDto) {
    return this.requests.listForAdmin(query);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  get(@Param('id', customRequestIdPipe) id: string) {
    return this.requests.getForAdmin(id);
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
  review(
    @Param('id', customRequestIdPipe) id: string,
    @Body() body: AdminReviewCustomRequestDto,
  ) {
    return this.requests.review(id, body);
  }
}
