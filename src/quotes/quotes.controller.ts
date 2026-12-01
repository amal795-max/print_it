import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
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
}
