import {
  Body,
  Controller,
  Header,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { customRequestIdPipe } from '../custom-requests/custom-request-id.pipe.js';
import { CreateQuoteDto } from './dto/create-quote.dto.js';
import { QuotesService } from './quotes.service.js';

@Controller('admin/custom-requests/:id/quotes')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminQuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Post()
  @Header('Cache-Control', 'private, no-store')
  issue(
    @Param('id', customRequestIdPipe) id: string,
    @CurrentUser('id') adminId: string,
    @Body() input: CreateQuoteDto,
  ) {
    return this.quotes.issue(id, adminId, input);
  }
}
