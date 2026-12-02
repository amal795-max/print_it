import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiCookieAuth,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { randomBytes } from 'node:crypto';
import { CurrentUser } from '../common/decorators/current-user.decorator.js';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import { AuthenticationService } from './authentication.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { VerifyOtpDto } from './dto/verify-otp.dto.js';
import { AuthGuard } from './guards/auth.guard.js';

@ApiTags('Auth')
@Controller('auth')
export class AuthenticationController {
  constructor(private readonly authenticationService: AuthenticationService) {}

  @Get('csrf-token')
  @ApiOperation({ summary: 'Bootstrap a CSRF token for the current session' })
  @Header('Cache-Control', 'no-store')
  async csrfToken(@Req() request: Request): Promise<{ csrfToken: string }> {
    if (!request.session.csrfToken) {
      request.session.csrfToken = randomBytes(32).toString('base64url');
      await new Promise<void>((resolve, reject) => {
        request.session.save((error?: Error) =>
          error ? reject(error) : resolve(),
        );
      });
    }
    return { csrfToken: request.session.csrfToken };
  }

  @Post('register')
  @ApiSecurity('CsrfToken')
  @ApiOperation({ summary: 'Register a new customer account' })
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  @HttpCode(HttpStatus.CREATED)
  register(@Body() dto: RegisterDto) {
    return this.authenticationService.register(dto);
  }

  @Post('verify-otp')
  @ApiSecurity('CsrfToken')
  @ApiOperation({ summary: 'Verify email using one-time OTP' })
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.authenticationService.verifyOtp(dto);
  }

  @Post('resend-otp')
  @ApiSecurity('CsrfToken')
  @ApiOperation({ summary: 'Resend email activation OTP' })
  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  resendOtp(@Body() dto: ResendOtpDto) {
    return this.authenticationService.resendOtp(dto);
  }

  @Post('login')
  @ApiSecurity('CsrfToken')
  @ApiOperation({ summary: 'Authenticate and create a session cookie' })
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto, @Req() request: Request) {
    return this.authenticationService.login(dto, request);
  }

  @Post('logout')
  @ApiCookieAuth('SessionCookie')
  @ApiSecurity('CsrfToken')
  @ApiOperation({ summary: 'End the current session' })
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    const { path, domain, secure, httpOnly, sameSite } = request.session.cookie;
    await this.authenticationService.logout(request);
    response.clearCookie(process.env.SESSION_NAME ?? 'sid', {
      path,
      domain,
      secure: secure === true,
      httpOnly,
      sameSite,
    });
  }

  @Get('me')
  @ApiCookieAuth('SessionCookie')
  @ApiOperation({ summary: 'Retrieve the current user and permissions' })
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: SessionUser) {
    return this.authenticationService.me(user);
  }
}
