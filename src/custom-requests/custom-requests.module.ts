import { NotificationsModule } from '../notifications/notifications.module.js';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { resolve } from 'node:path';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { RealtimeEventsModule } from '../realtime/realtime-events.js';
import { S3Bucket } from '../storage/s3-bucket.js';
import { StorageBackend, StorageModule } from '../storage/storage.module.js';
import { AdminCustomRequestsController } from './admin-custom-requests.controller.js';
import {
  AttachmentStorage,
  LocalAttachmentStorage,
  S3AttachmentStorage,
} from './attachment-storage.js';
import { CustomRequestMessage } from './custom-request-message.entity.js';
import { CustomRequestMessagesService } from './custom-request-messages.service.js';
import { CustomRequest } from './custom-request.entity.js';
import { CustomRequestsController } from './custom-requests.controller.js';
import { CustomRequestsService } from './custom-requests.service.js';
import { RequestAttachment } from './request-attachment.entity.js';

@Module({
  imports: [
    AuthenticationModule,
    NotificationsModule,
    RealtimeEventsModule,
    StorageModule,
    TypeOrmModule.forFeature([
      CustomRequest,
      RequestAttachment,
      CustomRequestMessage,
    ]),
  ],
  controllers: [CustomRequestsController, AdminCustomRequestsController],
  providers: [
    CustomRequestsService,
    CustomRequestMessagesService,
    {
      provide: AttachmentStorage,
      inject: [StorageBackend],
      useFactory: ({ s3 }: StorageBackend) =>
        s3
          ? new S3AttachmentStorage(
              new S3Bucket(s3.client, s3.attachmentsBucket),
            )
          : new LocalAttachmentStorage(resolve('.custom-request-uploads')),
    },
  ],
})
export class CustomRequestsModule {}
