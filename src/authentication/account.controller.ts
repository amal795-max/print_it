import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Logger,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import { AccountPasswordsService } from './account-passwords.service.js';
import { AuthenticationService } from './authentication.service.js';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  UpdateProfileDto,
} from './dto/account.dto.js';
import { AuthGuard } from './guards/auth.guard.js';
import { clearSessionCookie } from './session-cookie.js';

@ApiTags('Auth')
@Controller('auth')
export class AccountController {
  private readonly logger = new Logger(AccountController.name);

  constructor(
    private readonly authentication: AuthenticationService,
    private readonly passwords: AccountPasswordsService,
  ) {}

  @Patch('me')
  @UseGuards(AuthGuard)
  updateProfile(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateProfileDto,
    @Req() request: Request,
  ) {
    return this.authentication.updateProfile(userId, dto, request);
  }

  @Post('change-password')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser('id') userId: string,
    @Body() dto: ChangePasswordDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    await this.passwords.change(
      userId,
      request.session.credentialVersion ?? 0,
      clientIp(request),
      dto,
    );
    await this.closeRevokedSession(request, response);
    return { message: 'Password changed successfully' };
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  async forgotPassword(
    @Body() dto: ForgotPasswordDto,
    @Req() request: Request,
  ) {
    await this.passwords.forgot(dto.email, clientIp(request));
    return {
      message:
        'If the account is eligible, a password reset code will be sent.',
    };
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const userId = await this.passwords.reset(dto, clientIp(request));
    if (request.session?.user?.id === userId) {
      await this.closeRevokedSession(request, response);
    }
    return { message: 'Password reset successfully' };
  }

  private async closeRevokedSession(request: Request, response: Response) {
    const cookie = request.session.cookie;
    try {
      await this.authentication.logout(request);
    } catch {
      // The password transaction has already revoked this session.
      this.logger.warn(
        'Could not remove a revoked session from the session store',
      );
    }
    clearSessionCookie(response, cookie);
  }
}

function clientIp(request: Request): string {
  return request.ip ?? request.socket.remoteAddress ?? 'unknown';
}
