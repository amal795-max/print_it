import {
  Body,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Patch,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import { QuoteDecisionDto } from './dto/quote-decision.dto.js';
import { QuotesService } from './quotes.service.js';

const quoteIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException('Quote not found'),
});

@Controller('quotes')
@UseGuards(AuthGuard)
export class QuotesController {
  constructor(private readonly quotes: QuotesService) {}

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  get(@Param('id', quoteIdPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.quotes.get(id, user);
  }

  @Get(':id/shipping-preview')
  @UseGuards(RolesGuard)
  @Roles(UserRole.CUSTOMER)
  @Header('Cache-Control', 'private, no-store')
  previewShipping(
    @Param('id', quoteIdPipe) id: string,
    @CurrentUser('id') customerId: string,
  ) {
    return this.quotes.previewShipping(id, customerId);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(UserRole.CUSTOMER)
  @Header('Cache-Control', 'private, no-store')
  decide(
    @Param('id', quoteIdPipe) id: string,
    @CurrentUser('id') customerId: string,
    @Body() input: QuoteDecisionDto,
  ) {
    return this.quotes.decide(id, customerId, input);
  }
}
