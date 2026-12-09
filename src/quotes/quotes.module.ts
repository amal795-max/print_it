import { ConfigModule } from '@nestjs/config';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { AdminQuotesController } from './admin-quotes.controller.js';
import { Quote } from './quote.entity.js';
import { QuoteExpirySweep } from './quote-expiry.sweep.js';
import { QuotesController } from './quotes.controller.js';
import { QuotesService } from './quotes.service.js';

@Module({
  imports: [
    AuthenticationModule,
    ConfigModule,
    NotificationsModule,
    OrdersModule,
    TypeOrmModule.forFeature([Quote]),
  ],
  controllers: [AdminQuotesController, QuotesController],
  providers: [QuotesService, QuoteExpirySweep],
})
export class QuotesModule {}
