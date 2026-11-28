import * as bcrypt from 'bcrypt';
import {
  FindOperator,
  QueryFailedError,
  type FindOptionsWhere,
  type Repository,
} from 'typeorm';
import { expect, it, vi } from 'vitest';
import { UserRole } from './user-role.enum.js';
import type { User } from './user.entity.js';
import { UsersService } from './users.service.js';

const registration = {
  fullName: 'Jane Doe',
  email: 'user@example.com',
  phone: '+14155552671',
  password: 'Str0ng!Pass',
};

it('claims an OTP resend only for an unverified account outside the cooldown', async () => {
  const update = vi
    .fn()
    .mockResolvedValueOnce({ affected: 0 })
    .mockResolvedValueOnce({ affected: 1 });
  const service = new UsersService({ update } as unknown as Repository<User>);
  const expiresAt = new Date('2026-01-01T00:10:00Z');
  const cutoff = new Date('2026-01-01T00:09:00Z');

  await expect(
    service.saveResentOtp('user-id', 'test-hash', expiresAt, cutoff),
  ).resolves.toBe(false);
  await expect(
    service.saveResentOtp('user-id', 'test-hash', expiresAt, cutoff),
  ).resolves.toBe(true);
  const [criteria, values] = update.mock.calls[0];
  expect(criteria).toMatchObject({ id: 'user-id', isVerified: false });
  const expiry: FindOperator<Date> = criteria.otpExpiresAt;
  expect(expiry.getSql?.('"otp_expires_at"')).toBe(
    '("otp_expires_at" IS NULL OR "otp_expires_at" <= :cutoff)',
  );
  expect(expiry.objectLiteralParameters).toEqual({ cutoff });
  expect(values).toEqual({ otp: 'test-hash', otpExpiresAt: expiresAt });
});

it.each([
  { description: 'standard registration', dto: registration },
  {
    description: 'registration with an extra admin role',
    dto: { ...registration, role: UserRole.ADMIN },
  },
])('persists a customer for $description', async ({ dto }) => {
  const repository = {
    findOne: vi.fn().mockResolvedValue(null),
    create: vi.fn((user: Partial<User>) => user),
    save: vi.fn(async (user: Partial<User>) => ({ ...user, id: 'user-id' })),
  };
  const service = new UsersService(repository as unknown as Repository<User>);

  const user = await service.create(dto);

  expect(repository.save).toHaveBeenCalledWith({
    fullName: dto.fullName,
    email: dto.email,
    phone: dto.phone,
    passwordHash: expect.any(String),
    role: UserRole.CUSTOMER,
    isVerified: false,
  });
  expect(user.role).toBe(UserRole.CUSTOMER);
  await expect(bcrypt.compare(dto.password, user.passwordHash)).resolves.toBe(
    true,
  );
});

it('checks normalized email and exact phone before registering', async () => {
  const repository = {
    findOne: vi.fn().mockResolvedValue({ id: 'existing-user' }),
    save: vi.fn(),
  };
  const service = new UsersService(repository as unknown as Repository<User>);
  const email = '  MixedCase@example.com  ';

  await expect(
    service.create({ ...registration, email }),
  ).rejects.toMatchObject({
    status: 409,
    message: 'Email or phone is already in use',
  });
  const [{ where }] = repository.findOne.mock.calls[0];
  const condition: FindOperator<string> = where[0].email;
  expect(condition.getSql?.('"email"')).toBe(
    'lower(btrim("email")) = lower(btrim(:email))',
  );
  expect(condition.objectLiteralParameters).toEqual({ email });
  expect(where[1]).toEqual({ phone: registration.phone });
  expect(repository.save).not.toHaveBeenCalled();
});

it.each([
  ['users_email_ci_uq', 409],
  ['UQ_users_phone', 409],
  ['PK_users_id', undefined],
])(
  'handles the database unique violation for %s',
  async (constraint, status) => {
    const error = new QueryFailedError(
      'INSERT',
      [],
      Object.assign(new Error('duplicate'), {
        code: '23505',
        constraint,
      }),
    );
    const repository = {
      findOne: vi.fn().mockResolvedValue(null),
      create: vi.fn((user: Partial<User>) => user),
      save: vi.fn().mockRejectedValue(error),
    };
    const service = new UsersService(repository as unknown as Repository<User>);

    if (status === 409) {
      await expect(service.create(registration)).rejects.toMatchObject({
        status,
        message: 'Email or phone is already in use',
      });
    } else {
      await expect(service.create(registration)).rejects.toBe(error);
    }
  },
);

it.each([
  { affected: 1, consumed: true },
  { affected: 0, consumed: false },
  { affected: 2, consumed: false },
])(
  'consumes an OTP only when one row changes ($affected)',
  async ({ affected, consumed }) => {
    const repository = {
      update: vi
        .fn<
          (
            criteria: FindOptionsWhere<User>,
            changes: Partial<User>,
          ) => Promise<{ affected: number }>
        >()
        .mockResolvedValue({ affected }),
    };
    const service = new UsersService(repository as unknown as Repository<User>);

    await expect(service.consumeOtp('user-id', 'expected-hash')).resolves.toBe(
      consumed,
    );
    expect(repository.update).toHaveBeenCalledExactlyOnceWith(
      {
        id: 'user-id',
        otp: 'expected-hash',
        otpExpiresAt: expect.any(FindOperator),
        isVerified: false,
      },
      { isVerified: true, otp: null, otpExpiresAt: null },
    );

    const [[criteria]] = repository.update.mock.calls;
    const expiry = criteria.otpExpiresAt as FindOperator<Date>;
    expect(expiry.getSql?.('"otp_expires_at"')).toBe(
      '"otp_expires_at" > clock_timestamp()',
    );
  },
);
