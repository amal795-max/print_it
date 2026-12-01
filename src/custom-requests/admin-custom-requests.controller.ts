import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { customRequestIdPipe } from './custom-request-id.pipe.js';
import { CustomRequestsService } from './custom-requests.service.js';
import {
  AdminCustomRequestsPageDto,
  AdminReviewCustomRequestDto,
} from './dto/admin-custom-request.dto.js';

@Controller('admin/custom-requests')
@UseGuards(AuthGuard, RolesGuard)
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
