import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  Headers,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { CancelOrderDto } from './dto/cancel-order.dto.js';
import { CreateCatalogOrderDto } from './dto/create-catalog-order.dto.js';
import { OrdersPageDto } from './dto/orders-page.dto.js';
import { OrdersService } from './orders.service.js';

const orderIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException('Order not found'),
});

@Controller('orders')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER)
export class OrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Post()
  @Header('Cache-Control', 'private, no-store')
  async create(
    @CurrentUser('id') customerId: string,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() body: CreateCatalogOrderDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.orders.createCatalog(
      customerId,
      validateIdempotencyKey(rawIdempotencyKey),
      body,
    );
    response.status(result.replayed ? 200 : 201);
    return result.order;
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@CurrentUser('id') customerId: string, @Query() query: OrdersPageDto) {
    return this.orders.list(customerId, query);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  get(
    @CurrentUser('id') customerId: string,
    @Param('id', orderIdPipe) id: string,
  ) {
    return this.orders.get(customerId, id);
  }

  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  cancel(
    @CurrentUser('id') customerId: string,
    @Param('id', orderIdPipe) id: string,
    @Body() body: CancelOrderDto,
  ) {
    return this.orders.cancel(customerId, id, body);
  }
}

function validateIdempotencyKey(value: unknown): string {
  if (typeof value === 'string' && value.length >= 8 && value.length <= 128) {
    return value;
  }
  throw new BadRequestException({
    code: 'VALIDATION_ERROR',
    message: 'Validation failed',
    details: {
      fields: [
        {
          field: 'Idempotency-Key',
          code: 'INVALID_VALUE',
          message: 'Idempotency-Key must contain 8 to 128 characters',
        },
      ],
    },
  });
}
