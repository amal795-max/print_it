import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Query,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from '../authentication/guards/auth.guard.js';
import { Roles } from '../authentication/roles/roles.decorator.js';
import { RolesGuard } from '../authentication/roles/roles.guard.js';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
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
}
