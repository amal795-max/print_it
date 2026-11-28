import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { AdminController } from './admin.controller.js';
import { AuthenticationController } from './authentication.controller.js';
import { AuthenticationService } from './authentication.service.js';
import { AuthGuard } from './guards/auth.guard.js';
import { OtpService } from './otp/otp.service.js';
import { RolesGuard } from './roles/roles.guard.js';

@Module({
  imports: [UsersModule],
  controllers: [AuthenticationController, AdminController],
  providers: [
    AuthenticationService,
    OtpService,
    AuthGuard,
    RolesGuard,
  ],
  exports: [AuthenticationService, UsersModule, AuthGuard, RolesGuard],
})
export class AuthenticationModule {}
