import { NotificationsModule } from '../notifications/notifications.module.js';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { Order } from '../orders/order.entity.js';
import { PaymentAttempt } from './payment-attempt.entity.js';
import { PaymentAttemptsController } from './payment-attempts.controller.js';
import { PaymentAttemptsService } from './payment-attempts.service.js';

@Module({
  imports: [
    AuthenticationModule,
    NotificationsModule,
    TypeOrmModule.forFeature([Order, PaymentAttempt]),
  ],
  controllers: [PaymentAttemptsController],
  providers: [PaymentAttemptsService],
})
export class PaymentsModule {}
