import { ValidationPipe } from '@nestjs/common';
import { validate } from 'class-validator';
import { UpdateProfileDto } from './account.dto.js';
import { UserRole } from '../roles/user-role.enum.js';
import { LoginDto } from './login.dto.js';
import { RegisterDto } from './register.dto.js';
import { ResendOtpDto } from './resend-otp.dto.js';
import { VerifyOtpDto } from './verify-otp.dto.js';

describe('RegisterDto', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const metadata = { type: 'body', metatype: RegisterDto } as const;

  const createDto = (overrides: Partial<RegisterDto> = {}) =>
    Object.assign(new RegisterDto(), {
      fullName: 'Jane Doe',
      email: 'user@example.com',
      phone: '+14155552671',
      password: 'Str0ng!Pass',
      ...overrides,
    });

  it('accepts a valid registration payload', async () => {
    await expect(pipe.transform({ ...createDto() }, metadata)).resolves.toEqual(
      createDto(),
    );
  });

  it.each([
    [RegisterDto, { ...createDto() }],
    [LoginDto, { password: 'password' }],
    [VerifyOtpDto, { otp: '123456' }],
    [ResendOtpDto, {}],
  ] as const)(
    'trims the email while preserving its casing in %p',
    async (metatype, payload) => {
      await expect(
        pipe.transform(
          { ...payload, email: '  MixedCase@example.com  ' },
          {
            ...metadata,
            metatype,
          },
        ),
      ).resolves.toMatchObject({ email: 'MixedCase@example.com' });
    },
  );

  it('rejects a full name or phone beyond the schema limits', async () => {
    const errors = await validate(
      createDto({ fullName: 'A'.repeat(151), phone: '1'.repeat(31) }),
    );
    expect(errors.map(({ property }) => property)).toEqual([
      'fullName',
      'phone',
    ]);
    expect(errors.every(({ constraints }) => constraints?.maxLength)).toBe(
      true,
    );
  });

  it.each([
    ['091234567', true],
    ['1234567', true],
    ['+963912345678', true],
    ['+'.concat('9'.repeat(19)), true],
    ['123456', false],
    ['9'.repeat(21), false],
    ['++12345678', false],
    ['123+45678', false],
    ['12345ABC', false],
    ['123 45678', false],
    ['12345678\n', false],
    ['         ', false],
    ['١٢٣٤٥٦٧٨', false],
    [null, false],
  ] as const)(
    'applies the same phone rules to registration and profile for %j',
    async (phone, accepted) => {
      const registration = Object.assign(createDto(), { phone });
      const profile = Object.assign(new UpdateProfileDto(), { phone });
      for (const dto of [registration, profile]) {
        const errors = await validate(dto);
        expect(errors.some(({ property }) => property === 'phone')).toBe(
          !accepted,
        );
      }
    },
  );

  it('rejects a weak password', async () => {
    const errors = await validate(createDto({ password: 'stringst' }));

    expect(errors.map(({ property }) => property)).toContain('password');
  });

  it('rejects inputs that bcrypt would silently truncate', async () => {
    const errors = await validate(
      createDto({ password: 'Fixture1!' + 'é'.repeat(32) }),
    );
    expect(errors).toContainEqual(
      expect.objectContaining({
        property: 'password',
        constraints: {
          bcryptPasswordLength:
            'Password must be valid UTF-8 and at most 72 bytes',
        },
      }),
    );
  });

  it('rejects a client-supplied admin role', async () => {
    const payload = { ...createDto(), role: UserRole.ADMIN };

    await expect(pipe.transform(payload, metadata)).rejects.toMatchObject({
      response: {
        statusCode: 400,
        message: ['property role should not exist'],
      },
    });
  });

  it('validates login credentials without registration-only fields', async () => {
    const dto = Object.assign(new LoginDto(), {
      email: 'user@example.com',
      password: 'password',
    });

    const errors = await validate(dto);

    expect(errors).toHaveLength(0);
  });
});
