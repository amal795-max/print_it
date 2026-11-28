import { randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { MailerService } from '@nestjs-modules/mailer';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { User } from '../../users/user.entity.js';
import { UsersService } from '../../users/users.service.js';
import { ResendOtpDto } from '../dto/resend-otp.dto.js';
import { VerifyOtpDto } from '../dto/verify-otp.dto.js';
import {
  renderOtpEmailHtml,
  renderOtpEmailText,
} from './otp-email.template.js';

export interface OtpMessage {
  message: string;
}

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);
  private readonly otpTtlMs = 10 * 60 * 1000;
  private readonly resendCooldownMs = 60_000;
  private readonly otpSaltRounds = 10;
  private readonly mailDeadlineMs = 15_000;

  constructor(
    private readonly usersService: UsersService,
    private readonly mailerService: MailerService,
  ) {}

  /**
   * Emails and activates the initial OTP if no code has already been issued.
   */
  async issueForUser(user: User): Promise<void> {
    await this.issueOtp(user, false);
  }

  private async issueOtp(user: User, resend: boolean): Promise<void> {
    await this.usersService.issueOtpAfterDelivery(
      user.id,
      {
        ttlMs: this.otpTtlMs,
        cooldownMs: resend ? this.resendCooldownMs : undefined,
      },
      (email) => this.deliverOtp(email),
    );
  }

  private async deliverOtp(email: string): Promise<string> {
    const otp = this.generateOtp();
    const otpHash = await bcrypt.hash(otp, this.otpSaltRounds);
    const expiresInMinutes = this.otpTtlMs / 60_000;
    const deadline = new AbortController();

    try {
      await Promise.race([
        this.mailerService.sendMail({
          to: email,
          subject: 'Your verification code',
          text: renderOtpEmailText(otp, expiresInMinutes),
          html: renderOtpEmailHtml(otp, expiresInMinutes),
        }),
        delay(this.mailDeadlineMs, undefined, { signal: deadline.signal }).then(
          () => {
            throw new Error('OTP mail delivery timed out');
          },
        ),
      ]);
    } catch {
      throw new ServiceUnavailableException(
        'The verification email could not be sent. Request a new OTP.',
      );
    } finally {
      deadline.abort();
    }
    return otpHash;
  }

  /**
   * Verifies a 6-digit OTP and marks the account as verified.
   */
  async verify(dto: VerifyOtpDto): Promise<OtpMessage> {
    const user = await this.usersService.findByEmailWithOtp(dto.email);

    if (user?.isVerified) {
      throw new ConflictException({
        code: 'EMAIL_ALREADY_VERIFIED',
        message: 'Email is already verified',
      });
    }

    if (
      !user?.otp ||
      !user.otpExpiresAt ||
      user.otpExpiresAt.getTime() <= Date.now()
    ) {
      throw new BadRequestException('Invalid or expired OTP');
    }

    const matches = await bcrypt.compare(dto.otp, user.otp);
    if (!matches) {
      throw new BadRequestException('Invalid or expired OTP');
    }

    const consumed = await this.usersService.consumeOtp(user.id, user.otp);
    if (!consumed) {
      throw new BadRequestException('Invalid or expired OTP');
    }

    this.logger.log(`Email verified for user: ${user.id}`);
    return { message: 'Email verified successfully' };
  }

  /**
   * Issues a fresh OTP for an unverified account.
   */
  async resend(dto: ResendOtpDto): Promise<OtpMessage> {
    // Keep the response independent of account lookup, hashing, and mail delivery.
    void this.resendForEmail(dto.email).catch(() =>
      this.logger.error('OTP resend could not be completed'),
    );
    return {
      message: 'If the account is eligible, a verification code will be sent.',
    };
  }

  private async resendForEmail(email: string): Promise<void> {
    const user = await this.usersService.findByEmail(email);
    if (user && !user.isVerified) await this.issueOtp(user, true);
  }

  private generateOtp(): string {
    return randomInt(0, 1_000_000).toString().padStart(6, '0');
  }
}
