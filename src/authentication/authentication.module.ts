import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { UsersModule } from '../users/users.module.js';
import { AccountController } from './account.controller.js';
import { AccountPasswordsService } from './account-passwords.service.js';
import { AdminController } from './admin.controller.js';
import { AuthenticationController } from './authentication.controller.js';
import { AuthenticationService } from './authentication.service.js';
import { AuthGuard } from './guards/auth.guard.js';
import { OtpMailDeliveryService } from './otp/otp-mail-delivery.service.js';
import { OtpService } from './otp/otp.service.js';
import { RolesGuard } from './roles/roles.guard.js';
import { SessionIdentityService } from './session-identity.service.js';

@Module({
  imports: [ConfigModule, UsersModule],
  controllers: [AuthenticationController, AccountController, AdminController],
  providers: [
    AuthenticationService,
    AccountPasswordsService,
    SessionIdentityService,
    OtpService,
    OtpMailDeliveryService,
    AuthGuard,
    RolesGuard,
  ],
  exports: [
    AuthenticationService,
    UsersModule,
    AuthGuard,
    RolesGuard,
    SessionIdentityService,
  ],
})
export class AuthenticationModule {}
