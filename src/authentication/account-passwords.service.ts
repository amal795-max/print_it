import {
  BadRequestException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ThrottlerException } from '@nestjs/throttler';
import {
  createHmac,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { DataSource, IsNull, Not, Raw } from 'typeorm';
import { hashUserPassword } from '../users/user-password.js';
import { User } from '../users/user.entity.js';
import { emailMatches, UsersService } from '../users/users.service.js';
import type { ChangePasswordDto, ResetPasswordDto } from './dto/account.dto.js';
import { OtpMailDeliveryService } from './otp/otp-mail-delivery.service.js';
import { PasswordResetChallenge } from './password-reset-challenge.entity.js';

const maxChallengeAttempts = 5;
const minute = 60;
const limits = {
  change: { ip: 10, account: 10 },
  forgot: { ip: 10, account: 5 },
  reset: { ip: 30, account: 10 },
} as const;
const unexpired = () => Raw((column) => `${column} > clock_timestamp()`);
const revokedChallenge = { codeDigest: null, delivered: false } as const;

@Injectable()
export class AccountPasswordsService {
  private readonly logger = new Logger(AccountPasswordsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly config: ConfigService,
    private readonly users: UsersService,
    private readonly mail: OtpMailDeliveryService,
  ) {}

  async change(
    id: string,
    version: number,
    ip: string,
    dto: ChangePasswordDto,
  ): Promise<void> {
    await this.limit('change', ip, id);
    const user = await this.dataSource
      .getRepository(User)
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where({ id, credentialVersion: version, isVerified: true })
      .getOne();
    if (!user) throw new UnauthorizedException('Authentication required');
    if (!(await this.users.validatePassword(user, dto.currentPassword))) {
      throw new BadRequestException({
        code: 'CURRENT_PASSWORD_INCORRECT',
        message: 'Current password is incorrect',
      });
    }
    if (dto.currentPassword === dto.newPassword) {
      throw new BadRequestException({
        code: 'PASSWORD_UNCHANGED',
        message: 'New password must differ from the current password',
      });
    }

    const passwordHash = await hashUserPassword(dto.newPassword);
    await this.dataSource.transaction(async (manager) => {
      const result = await manager.getRepository(User).update(
        {
          id,
          isVerified: true,
          credentialVersion: version,
          passwordHash: user.passwordHash,
        },
        {
          passwordHash,
          credentialVersion: () => 'credential_version + 1',
          updatedAt: () => 'clock_timestamp()',
        },
      );
      if (result.affected !== 1) {
        throw new UnauthorizedException('Authentication required');
      }
      // Clear the code while preserving the account's issuance cooldown.
      await manager
        .getRepository(PasswordResetChallenge)
        .update({ userId: id }, revokedChallenge);
    });
  }

  async forgot(email: string, ip: string): Promise<void> {
    await this.limit('forgot', ip, email);
    // The HTTP response depends on the same work for every valid address.
    void this.issueAndDeliver(email).catch(() =>
      this.logger.warn(
        'Password reset email could not be prepared or confirmed',
      ),
    );
  }

  async reset(dto: ResetPasswordDto, ip: string): Promise<string> {
    await this.limit('reset', ip, dto.email);
    const resetUserId = await this.dataSource.transaction(async (manager) => {
      const users = manager.getRepository(User);
      // Reserve, consume, and change credentials in the same lock order.
      const user = await users.findOne({
        where: { email: emailMatches(dto.email), isVerified: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) return;

      const challenges = manager.getRepository(PasswordResetChallenge);
      const challenge = await challenges
        .createQueryBuilder('challenge')
        .addSelect('challenge.codeDigest')
        .where({
          userId: user.id,
          delivered: true,
          expiresAt: unexpired(),
          attempts: Raw((column) => `${column} < :maxAttempts`, {
            maxAttempts: maxChallengeAttempts,
          }),
        })
        .getOne();
      if (!challenge?.codeDigest) return;

      const expected = this.digest(
        'code',
        user.id,
        challenge.challengeId,
        dto.otp,
      );
      if (!timingSafeEqual(challenge.codeDigest, expected)) {
        // Commit the attempt before returning the generic error.
        await challenges.increment({ userId: user.id }, 'attempts', 1);
        return;
      }

      const passwordHash = await hashUserPassword(dto.newPassword);
      const consumed = await challenges.update(
        { userId: user.id, expiresAt: unexpired() },
        revokedChallenge,
      );
      if (consumed.affected !== 1) return;

      await users.update(user.id, {
        passwordHash,
        credentialVersion: () => 'credential_version + 1',
        updatedAt: () => 'clock_timestamp()',
      });
      return user.id;
    });

    if (!resetUserId) {
      throw new BadRequestException({
        code: 'INVALID_OR_EXPIRED_OTP',
        message: 'Invalid or expired OTP',
      });
    }
    return resetUserId;
  }

  private async issueAndDeliver(email: string): Promise<void> {
    const delivery = await this.dataSource.transaction(async (manager) => {
      const user = await manager.getRepository(User).findOne({
        where: { email: emailMatches(email), isVerified: true },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user) return;

      const challenges = manager.getRepository(PasswordResetChallenge);
      const coolingDown = await challenges.existsBy({
        userId: user.id,
        issuedAt: Raw(
          (column) => `${column} > clock_timestamp() - interval '60 seconds'`,
        ),
      });
      if (coolingDown) return;

      const otp = randomInt(0, 1_000_000).toString().padStart(6, '0');
      const challengeId = randomUUID();
      await challenges.upsert(
        {
          userId: user.id,
          challengeId,
          codeDigest: this.digest('code', user.id, challengeId, otp),
          issuedAt: () => 'statement_timestamp()',
          expiresAt: () => "statement_timestamp() + interval '10 minutes'",
          attempts: 0,
          delivered: false,
        },
        ['userId'],
      );
      return { userId: user.id, email: user.email, challengeId, otp };
    });
    if (!delivery) return;

    const { userId, challengeId, otp } = delivery;
    await this.mail.send({
      to: delivery.email,
      subject: 'Your Print It password reset code',
      text: `Your Print It password reset code is ${otp}. It expires in 10 minutes. If you did not request a password reset, you can ignore this email.`,
      html: `<h1>Reset your Print It password</h1><p>Your password reset code is <strong>${otp}</strong>. It expires in 10 minutes.</p><p>If you did not request a password reset, you can ignore this email.</p>`,
    });
    // A late provider response cannot activate a replaced or revoked challenge.
    await this.dataSource
      .getRepository(PasswordResetChallenge)
      .update(
        {
          userId,
          challengeId,
          expiresAt: unexpired(),
          codeDigest: Not(IsNull()),
        },
        { delivered: true },
      );
  }

  private async limit(
    action: keyof typeof limits,
    ip: string,
    account: string,
  ) {
    const { ip: ipLimit, account: accountLimit } = limits[action];
    await this.takeRateLimit(
      this.digest('rate-limit', action, 'ip', ip.replace(/^::ffff:/i, '')),
      ipLimit,
      minute,
    );

    // Match PostgreSQL's case folding even for non-ASCII addresses and unknown accounts.
    const [{ normalized }] = await this.dataSource.query<
      { normalized: string }[]
    >('SELECT lower(btrim($1::text)) AS normalized', [account]);
    await this.takeRateLimit(
      this.digest('rate-limit', action, 'account', normalized),
      accountLimit,
      15 * minute,
    );
    await this.dataSource.query(`
      DELETE FROM account_rate_limits WHERE bucket_key IN (
        SELECT bucket_key FROM account_rate_limits
        WHERE expires_at <= statement_timestamp()
        ORDER BY expires_at LIMIT 16 FOR UPDATE SKIP LOCKED
      )
    `);
  }

  private async takeRateLimit(key: Buffer, limit: number, seconds: number) {
    const allowed = await this.dataSource.query<unknown[]>(
      `
      INSERT INTO account_rate_limits AS bucket (bucket_key, request_count, expires_at)
      VALUES ($1, 1, statement_timestamp() + $2 * interval '1 second')
      ON CONFLICT (bucket_key) DO UPDATE SET
        request_count = CASE WHEN bucket.expires_at <= statement_timestamp()
          THEN 1 ELSE bucket.request_count + 1 END,
        expires_at = CASE WHEN bucket.expires_at <= statement_timestamp()
          THEN EXCLUDED.expires_at ELSE bucket.expires_at END
      WHERE bucket.expires_at <= statement_timestamp() OR bucket.request_count < $3
      RETURNING 1
    `,
      [key, seconds, limit],
    );
    if (allowed.length === 0) throw new ThrottlerException();
  }

  private digest(purpose: 'code' | 'rate-limit', ...fields: string[]): Buffer {
    const configured = this.config.get<string>('PASSWORD_RESET_SECRET');
    if (configured && !/^[0-9a-f]{64}$/i.test(configured)) {
      throw new Error('PASSWORD_RESET_SECRET must be a 32-byte hex secret');
    }
    const key = configured
      ? Buffer.from(configured, 'hex')
      : createHmac('sha256', this.config.getOrThrow<string>('SESSION_SECRET'))
          .update('print-it/account-recovery/v1')
          .digest();
    return createHmac('sha256', key)
      .update(
        JSON.stringify(['print-it/account-recovery/v1', purpose, ...fields]),
      )
      .digest();
  }
}
