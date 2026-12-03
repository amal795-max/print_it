import {
  Body,
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { AdminAdvanceOrderDto } from './dto/admin-advance-order.dto.js';
import { AdminOrdersPageDto } from './dto/admin-orders-page.dto.js';
import { OrdersService } from './orders.service.js';

const orderIdPipe = new ParseUUIDPipe({
  exceptionFactory: () => new NotFoundException('Order not found'),
});

@Controller('admin/orders')
@UseGuards(AuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
export class AdminOrdersController {
  constructor(private readonly orders: OrdersService) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  list(@Query() query: AdminOrdersPageDto) {
    return this.orders.listForAdmin(query);
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  get(@Param('id', orderIdPipe) id: string) {
    return this.orders.getForAdmin(id);
  }

  @Patch(':id')
  @Header('Cache-Control', 'private, no-store')
  advance(
    @Param('id', orderIdPipe) id: string,
    @Body() body: AdminAdvanceOrderDto,
  ) {
    return this.orders.advanceForAdmin(id, body);
  }
}
