import {
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import { User } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';
import { LoginDto } from './dto/login.dto.js';
import { RegisterDto } from './dto/register.dto.js';
import { ResendOtpDto } from './dto/resend-otp.dto.js';
import { VerifyOtpDto } from './dto/verify-otp.dto.js';
import { OtpService } from './otp/otp.service.js';
import { toSessionUser } from './session-identity.service.js';

type PublicUser = SessionUser & Pick<User, 'createdAt'>;

export interface AuthMessage {
  message: string;
}

export interface AuthResponse {
  user: PublicUser;
}

@Injectable()
export class AuthenticationService {
  private readonly logger = new Logger(AuthenticationService.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly otpService: OtpService,
  ) {}

  /**
   * Registers a user and triggers OTP email verification.
   */
  async register(dto: RegisterDto): Promise<AuthResponse> {
    const user = await this.usersService.create(dto);
    await this.otpService.issueForUser(user);
    return { user: this.toPublicUser(user) };
  }

  /**
   * Verifies a registration OTP.
   */
  async verifyOtp(dto: VerifyOtpDto): Promise<AuthMessage> {
    return this.otpService.verify(dto);
  }

  /**
   * Resends a registration OTP.
   */
  async resendOtp(dto: ResendOtpDto): Promise<AuthMessage> {
    return this.otpService.resend(dto);
  }

  /**
   * Validates credentials, regenerates the session, and stores the user payload.
   */
  async login(dto: LoginDto, request: Request): Promise<AuthResponse> {
    const user = await this.usersService.findByEmailWithPassword(dto.email);
    const valid =
      user !== null &&
      (await this.usersService.validatePassword(user, dto.password));

    if (!valid || !user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    if (!user.isVerified) {
      throw new ForbiddenException({
        code: 'EMAIL_NOT_VERIFIED',
        message: 'Email is not verified. Complete OTP verification first.',
      });
    }

    await this.regenerateSession(request);

    request.session.user = toSessionUser(user);
    // Keep the version of the hash we checked, even if a concurrent reset committed.
    request.session.credentialVersion = user.credentialVersion;
    this.logger.log(`User logged in: ${user.id}`);
    return { user: this.toPublicUser(user) };
  }

  /**
   * Destroys the current session.
   */
  async logout(request: Request): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      request.session.destroy((error?: Error) => {
        if (error) reject(error);
        else resolve();
      });
    });
  }

  /**
   * Returns the current authenticated user from the database.
   */
  async me(sessionUser: SessionUser): Promise<PublicUser> {
    const user = await this.usersService.findByIdOrFail(sessionUser.id);
    return this.toPublicUser(user);
  }

  async updateProfile(
    userId: string,
    profile: Partial<Pick<User, 'fullName' | 'phone'>>,
    request: Request,
  ): Promise<PublicUser> {
    const user = await this.usersService.updateProfile(
      userId,
      request.session.credentialVersion ?? 0,
      profile,
    );
    request.session.user = toSessionUser(user);
    return this.toPublicUser(user);
  }

  /**
   * Lists all users for admin endpoints.
   */
  async findAllUsers(): Promise<PublicUser[]> {
    const users = await this.usersService.findAll();
    return users.map((user) => this.toPublicUser(user));
  }

  private toPublicUser(user: User): PublicUser {
    return { ...toSessionUser(user), createdAt: user.createdAt };
  }

  private regenerateSession(request: Request): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      request.session.regenerate((error?: Error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve();
      });
    });
  }
}
