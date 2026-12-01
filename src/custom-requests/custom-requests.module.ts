import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { resolve } from 'node:path';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { AdminCustomRequestsController } from './admin-custom-requests.controller.js';
import {
  AttachmentStorage,
  LocalAttachmentStorage,
} from './attachment-storage.js';
import { CustomRequest } from './custom-request.entity.js';
import { CustomRequestsController } from './custom-requests.controller.js';
import { CustomRequestsService } from './custom-requests.service.js';
import { RequestAttachment } from './request-attachment.entity.js';

@Module({
  imports: [
    AuthenticationModule,
    TypeOrmModule.forFeature([CustomRequest, RequestAttachment]),
  ],
  controllers: [CustomRequestsController, AdminCustomRequestsController],
  providers: [
    CustomRequestsService,
    {
      provide: AttachmentStorage,
      useFactory: () =>
        new LocalAttachmentStorage(resolve('.custom-request-uploads')),
    },
  ],
})
export class CustomRequestsModule {}
