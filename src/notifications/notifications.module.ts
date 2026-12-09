import { ConfigModule } from '@nestjs/config';
import { NotificationWriter } from './notification-writer.js';
import { RealtimeEventsModule } from '../realtime/realtime-events.js';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { Notification } from './notification.entity.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [
    ConfigModule,
    AuthenticationModule,
    RealtimeEventsModule,
    TypeOrmModule.forFeature([Notification]),
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationWriter],
  exports: [NotificationWriter],
})
export class NotificationsModule {}
