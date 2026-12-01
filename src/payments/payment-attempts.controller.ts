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
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { MockPaymentDto } from './dto/mock-payment.dto.js';
import { PaymentAttemptsService } from './payment-attempts.service.js';

const orderIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException('Order not found'),
});

@Controller('orders/:id/payment-attempts')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.CUSTOMER)
export class PaymentAttemptsController {
  constructor(private readonly payments: PaymentAttemptsService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(
    @CurrentUser('id') customerId: string,
    @Param('id', orderIdPipe) orderId: string,
  ) {
    return this.payments.list(customerId, orderId);
  }

  @Post()
  @Header('Cache-Control', 'private, no-store')
  async create(
    @CurrentUser('id') customerId: string,
    @Param('id', orderIdPipe) orderId: string,
    @Headers('idempotency-key') rawIdempotencyKey: string | undefined,
    @Body() input: MockPaymentDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.payments.create(
      customerId,
      orderId,
      validateIdempotencyKey(rawIdempotencyKey),
      input,
    );
    response.status(result.replayed ? 200 : 201);
    return result.body;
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
