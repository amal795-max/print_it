import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Query,
} from '@nestjs/common';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { customRequestIdPipe } from './custom-request-id.pipe.js';
import { CustomRequestsService } from './custom-requests.service.js';
import {
  AdminCustomRequestsPageDto,
  AdminReviewCustomRequestDto,
} from './dto/admin-custom-request.dto.js';

@Controller('admin/custom-requests')
@Roles(UserRole.ADMIN)
export class AdminCustomRequestsController {
  constructor(private readonly requests: CustomRequestsService) {}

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

  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  review(
    @Param('id', customRequestIdPipe) id: string,
    @Body() body: AdminReviewCustomRequestDto,
  ) {
    return this.requests.review(id, body);
  }
}
