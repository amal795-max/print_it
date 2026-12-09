import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AuthenticationModule } from '../authentication/authentication.module.js';
import { RealtimeEventsModule } from './realtime-events.js';
import { RealtimeServer } from './realtime.server.js';

@Module({
  imports: [AuthenticationModule, ConfigModule, RealtimeEventsModule],
  providers: [RealtimeServer],
  exports: [RealtimeServer],
})
export class RealtimeModule {}
