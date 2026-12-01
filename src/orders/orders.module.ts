import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { OrdersService } from './orders.service.js';

@Module({
  imports: [ConfigModule],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
