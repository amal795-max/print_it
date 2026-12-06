import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { IsNull, QueryFailedError, Raw, Repository } from 'typeorm';
import { UserRole } from '../authentication/roles/user-role.enum.js';
import { hashUserPassword } from './user-password.js';
import { User } from './user.entity.js';

type CreateUserInput = {
  fullName: string;
  email: string;
  phone: string;
  password: string;
};

export function emailMatches(email: string) {
  return Raw((column) => `lower(btrim(${column})) = lower(btrim(:email))`, {
    email,
  });
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
  ) {}

  /**
   * Creates a user account with a bcrypt-hashed password.
   */
  async create(dto: CreateUserInput): Promise<User> {
    const existing = await this.userRepository.findOne({
      where: [{ email: emailMatches(dto.email) }, { phone: dto.phone }],
    });

    if (existing) {
      throw new ConflictException('Email or phone is already in use');
    }

    const passwordHash = await hashUserPassword(dto.password);
    const user = this.userRepository.create({
      fullName: dto.fullName,
      email: dto.email,
      phone: dto.phone,
      passwordHash,
      role: UserRole.CUSTOMER,
      isVerified: false,
    });

    try {
      const saved = await this.userRepository.save(user);
      this.logger.log(`Created user: ${saved.id}`);
      return saved;
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const { driverError } = error;
        if (
          'code' in driverError &&
          driverError.code === '23505' &&
          'constraint' in driverError &&
          (driverError.constraint === 'users_email_ci_uq' ||
            driverError.constraint === 'UQ_users_phone')
        ) {
          throw new ConflictException('Email or phone is already in use');
        }
      }
      throw error;
    }
  }

  async updateProfile(
    id: string,
    credentialVersion: number,
    { fullName, phone }: Partial<Pick<User, 'fullName' | 'phone'>>,
  ): Promise<User> {
    try {
      return await this.userRepository.manager.transaction(async (manager) => {
        const users = manager.getRepository(User);
        const result = await users.update(
          { id, credentialVersion, isVerified: true },
          { fullName, phone, updatedAt: () => 'clock_timestamp()' },
        );
        if (result.affected !== 1) {
          throw new UnauthorizedException('Authentication required');
        }
        return users.findOneByOrFail({ id });
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        'code' in error.driverError &&
        error.driverError.code === '23505' &&
        'constraint' in error.driverError &&
        error.driverError.constraint === 'UQ_users_phone'
      ) {
        throw new ConflictException({
          code: 'PHONE_ALREADY_IN_USE',
          message: 'Phone is already in use',
        });
      }
      throw error;
    }
  }

  async issueOtpAfterDelivery(
    userId: string,
    { ttlMs, cooldownMs }: { ttlMs: number; cooldownMs?: number },
    deliver: (email: string) => Promise<string>,
  ): Promise<void> {
    await this.userRepository.manager.transaction(
      'READ COMMITTED',
      async (manager) => {
        // Serialize issuers without locking the row against OTP verification during SMTP.
        const lockKey = [`print-it:otp-issuance:${userId}`];
        if (cooldownMs === undefined) {
          await manager.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
            lockKey,
          );
        } else {
          const [{ acquired }] = await manager.query<{ acquired: boolean }[]>(
            'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS acquired',
            lockKey,
          );
          if (!acquired) return;
        }

        const users = manager.getRepository(User);
        const eligible =
          cooldownMs === undefined
            ? { otp: IsNull(), otpExpiresAt: IsNull() }
            : {
                otpExpiresAt: Raw(
                  (column) =>
                    `(${column} IS NULL OR ${column} <= clock_timestamp() + :remainingMs * interval '1 millisecond')`,
                  { remainingMs: ttlMs - cooldownMs },
                ),
              };
        const user = await users
          .createQueryBuilder('user')
          .addSelect('user.otp')
          .where({ id: userId, isVerified: false, ...eligible })
          .getOne();
        if (!user) return;

        const otp = await deliver(user.email);
        // Delivery can race with consumption. Replace only the hash we observed.
        await users
          .createQueryBuilder()
          .update(User)
          .set({
            otp,
            otpExpiresAt: () =>
              "clock_timestamp() + :ttlMs * interval '1 millisecond'",
          })
          .where({ id: userId, isVerified: false, otp: user.otp ?? IsNull() })
          .setParameter('ttlMs', ttlMs)
          .execute();
      },
    );
  }

  /**
   * Loads a user by email including the OTP hash.
   */
  async findByEmailWithOtp(email: string): Promise<User | null> {
    return this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.otp')
      .where({ email: emailMatches(email) })
      .getOne();
  }

  /**
   * Loads a user by email without secret columns.
   */
  async findByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOne({
      where: { email: emailMatches(email) },
    });
  }

  /**
   * Consumes the OTP only if it is still current and unexpired.
   */
  async consumeOtp(userId: string, expectedOtpHash: string): Promise<boolean> {
    const result = await this.userRepository.update(
      {
        id: userId,
        otp: expectedOtpHash,
        otpExpiresAt: Raw((column) => `${column} > clock_timestamp()`),
        isVerified: false,
      },
      { isVerified: true, otp: null, otpExpiresAt: null },
    );

    return result.affected === 1;
  }

  /**
   * Loads a user by email including the password hash for credential checks.
   */
  async findByEmailWithPassword(email: string): Promise<User | null> {
    return this.userRepository
      .createQueryBuilder('user')
      .addSelect('user.passwordHash')
      .where({ email: emailMatches(email) })
      .getOne();
  }

  /**
   * Loads a user by id without the password hash.
   */
  async findById(id: string): Promise<User | null> {
    return this.userRepository.findOne({ where: { id } });
  }

  /**
   * Loads a user by id or throws NotFoundException.
   */
  async findByIdOrFail(id: string): Promise<User> {
    const user = await this.findById(id);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }

  /**
   * Returns all users (password hash excluded by entity select:false).
   */
  async findAll(): Promise<User[]> {
    return this.userRepository.find({
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Compares a plain password with the stored bcrypt hash.
   */
  async validatePassword(user: User, password: string): Promise<boolean> {
    return bcrypt.compare(password, user.passwordHash);
  }
}
