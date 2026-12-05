import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { ProductVariant } from '../product-variants/product-variant.entity.js';
import { AdminOrdersController } from './admin-orders.controller.js';
import { OrderNotificationProducer } from './notifications/order-notification.producer.js';
import { OrderItem } from './order-item.entity.js';
import { Order } from './order.entity.js';
import { OrdersController } from './orders.controller.js';
import { OrdersService } from './orders.service.js';

@Module({
  imports: [
    AuthenticationModule,
    ConfigModule,
    TypeOrmModule.forFeature([Order, OrderItem, ProductVariant]),
  ],
  controllers: [OrdersController, AdminOrdersController],
  providers: [OrdersService, OrderNotificationProducer],
  exports: [OrdersService],
})
export class OrdersModule {}
