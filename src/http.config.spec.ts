import { MailerService } from '@nestjs-modules/mailer';
import { Controller, Get, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import * as bcrypt from 'bcrypt';
import { readFile } from 'node:fs/promises';
import request from 'supertest';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { parse } from 'yaml';
import { AccountController } from './authentication/account.controller.js';
import { AccountPasswordsService } from './authentication/account-passwords.service.js';
import { AdminController } from './authentication/admin.controller.js';
import { sessionGuardProviders } from './authentication/guards/session-guard.providers.js';
import { AuthenticationController } from './authentication/authentication.controller.js';
import { AuthenticationService } from './authentication/authentication.service.js';
import { OtpMailDeliveryService } from './authentication/otp/otp-mail-delivery.service.js';
import { OtpService } from './authentication/otp/otp.service.js';
import { Public } from './authentication/public.decorator.js';
import { Roles } from './authentication/roles/roles.decorator.js';
import { UserRole } from './authentication/roles/user-role.enum.js';
import { SessionIdentityService } from './authentication/session-identity.service.js';
import { createSessionMiddleware } from './config/session.config.js';
import { configureHttp } from './http.config.js';
import { UsersService } from './users/users.service.js';

const frontend = 'http://localhost:3100';
const registration = {
  fullName: 'Jane Doe',
  email: 'customer@example.com',
  phone: '+14155552671',
  password: 'FixtureStrong1!',
};

const publicUser = {
  id: '11111111-1111-1111-1111-111111111111',
  fullName: registration.fullName,
  email: registration.email,
  phone: registration.phone,
  role: UserRole.CUSTOMER,
  isVerified: false,
  createdAt: '2026-01-01T00:00:00.000Z',
};

const users = {
  create: vi.fn(),
  findAll: vi.fn(),
  issueOtpAfterDelivery: vi.fn(),
  findByEmail: vi.fn(),
  findByEmailWithOtp: vi.fn(),
  consumeOtp: vi.fn(),
  findByEmailWithPassword: vi.fn(),
  validatePassword: vi.fn(),
  findById: vi.fn(),
  findByIdOrFail: vi.fn(),
  updateProfile: vi.fn(),
};
const accountPasswords = { change: vi.fn(), forgot: vi.fn(), reset: vi.fn() };
const sendMail = vi.fn();
const genericAck = {
  message: 'If the account is eligible, a verification code will be sent.',
};
function expectCsrfRejected(body: unknown) {
  expect(body).toEqual({
    error: {
      code: 'CSRF_TOKEN_INVALID',
      message: 'Missing or invalid CSRF token',
      details: {
        hasSession: expect.any(Boolean),
        hasSessionToken: expect.any(Boolean),
        hasCsrfHeader: expect.any(Boolean),
        hint: expect.any(String),
      },
    },
  });
}
const csrfPath = '/api/v1/auth/csrf-token';

@Controller('session-policy-probe')
class SessionPolicyProbeController {
  @Get()
  read() {
    return { ok: true };
  }
}

@Controller('role-policy-probe')
@Roles(UserRole.ADMIN)
class RolePolicyProbeController {
  @Get()
  @Public()
  read() {
    return { ok: true };
  }
}

describe('HTTP API v1 Auth', () => {
  let app: INestApplication;
  let otpHash: string;

  beforeAll(async () => {
    otpHash = await bcrypt.hash('123456', 4);
  });

  beforeEach(async () => {
    vi.resetAllMocks();
    vi.stubEnv('SESSION_NAME', 'sid');
    vi.stubEnv('CSRF_DISABLED', undefined);
    users.create.mockResolvedValue({ ...publicUser, passwordHash: 'hidden' });
    users.findByEmailWithPassword.mockResolvedValue({
      ...publicUser,
      isVerified: true,
      passwordHash: 'hidden',
      credentialVersion: 1,
    });
    users.validatePassword.mockResolvedValue(true);
    users.findByIdOrFail.mockResolvedValue({ ...publicUser, isVerified: true });
    users.findById.mockResolvedValue({
      ...publicUser,
      isVerified: true,
      credentialVersion: 1,
    });
    users.findByEmail.mockResolvedValue(null);
    users.findByEmailWithOtp.mockResolvedValue({
      ...publicUser,
      otp: otpHash,
      otpExpiresAt: new Date(Date.now() + 60_000),
    });
    users.consumeOtp.mockResolvedValue(true);
    users.issueOtpAfterDelivery.mockImplementation(
      async (_id, _options, deliver) => {
        await deliver(registration.email);
      },
    );
    sendMail.mockResolvedValue(undefined);

    const module = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }]),
      ],
      controllers: [
        AuthenticationController,
        AccountController,
        AdminController,
        SessionPolicyProbeController,
        RolePolicyProbeController,
      ],
      providers: [
        AuthenticationService,
        SessionIdentityService,
        { provide: AccountPasswordsService, useValue: accountPasswords },
        OtpService,
        OtpMailDeliveryService,
        {
          provide: ConfigService,
          useValue: new ConfigService({ MAIL_PROVIDER: 'smtp' }),
        },
        { provide: UsersService, useValue: users },
        { provide: MailerService, useValue: { sendMail } },
        { provide: APP_GUARD, useClass: ThrottlerGuard },
        ...sessionGuardProviders,
      ],
    }).compile();

    app = module.createNestApplication({ logger: false });
    app.use(
      await createSessionMiddleware(
        new ConfigService({
          SESSION_STORE: 'memory',
          SESSION_NAME: 'sid',
          SESSION_SECRET: 'http-test-session-only',
          SESSION_MAX_AGE: '86400000',
          NODE_ENV: 'test',
        }),
      ),
    );
    await configureHttp(app, frontend);
    await app.init();
  });

  afterEach(async () => {
    await app?.close();
    vi.unstubAllEnvs();
  });

  async function bootstrap(agent: ReturnType<typeof request.agent>) {
    return agent.get(csrfPath).set('Origin', frontend).expect(200);
  }

  it('requires a current verified session on a route with no policy metadata', async () => {
    const agent = request.agent(app.getHttpServer());
    const path = '/api/v1/session-policy-probe';
    const { body: { csrfToken } } = await bootstrap(agent);
    await agent.get(path).expect(401);
    await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send({ email: registration.email, password: registration.password })
      .expect(200);
    await agent.get(path).expect(200, { ok: true });

    users.findById.mockResolvedValue({ ...publicUser, credentialVersion: 1 });
    await agent.get(path).expect(403);
    users.findById.mockResolvedValue({
      ...publicUser,
      isVerified: true,
      credentialVersion: 2,
    });
    await agent.get(path).expect(401);
  });

  it('rejects a public handler that inherits an admin role even for an authenticated admin', async () => {
    const agent = request.agent(app.getHttpServer());
    const path = '/api/v1/role-policy-probe';
    await agent.get(path).expect(403);

    const admin = {
      ...publicUser,
      role: UserRole.ADMIN,
      isVerified: true,
      credentialVersion: 1,
    };
    users.findByEmailWithPassword.mockResolvedValue(admin);
    users.findById.mockResolvedValue(admin);
    users.findAll.mockResolvedValue([admin]);
    const { body: { csrfToken } } = await bootstrap(agent);
    await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send({ email: registration.email, password: registration.password })
      .expect(200);
    await agent.get('/api/v1/admin/users').expect(200);
    await agent.get(path).expect(403);
  });

  it('serves credentialed CORS preflight without issuing a session and persists the bootstrap token', async () => {
    const agent = request.agent(app.getHttpServer());
    const preflight = await agent
      .options('/api/v1/auth/register')
      .set('Origin', frontend)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,x-csrf-token')
      .expect(204);
    expect(preflight.headers['access-control-allow-origin']).toBe(frontend);
    expect(preflight.headers['access-control-allow-credentials']).toBe('true');
    expect(preflight.headers['access-control-allow-headers']).toContain(
      'x-csrf-token',
    );
    expect(preflight.headers['set-cookie']).toBeUndefined();

    const response = await bootstrap(agent);
    expect(response.headers['access-control-allow-origin']).toBe(frontend);
    expect(response.headers['access-control-allow-credentials']).toBe('true');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['set-cookie'][0]).toMatch(
      /^sid=.*; Path=\/; Expires=.*; HttpOnly; SameSite=Strict$/,
    );
    expect(response.body.csrfToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await bootstrap(agent)).body).toEqual(response.body);
  });

  it('rejects missing, invalid, and cross-session tokens before Auth side effects', async () => {
    const agent = request.agent(app.getHttpServer());
    const other = request.agent(app.getHttpServer());
    const {
      body: { csrfToken },
    } = await bootstrap(other);
    await bootstrap(agent);
    for (const path of [
      'register',
      'verify-otp',
      'resend-otp',
      'login',
      'logout',
    ]) {
      const { body } = await agent
        .post('/api/v1/auth/' + path)
        .send(registration)
        .expect(403);
      expectCsrfRejected(body);
    }
    expectCsrfRejected(
      (
        await agent
          .post('/api/v1/auth/register')
          .set('X-CSRF-Token', 'invalid')
          .send(registration)
          .expect(403)
      ).body,
    );
    expectCsrfRejected(
      (
        await agent
          .post('/api/v1/auth/register')
          .set('X-CSRF-Token', csrfToken)
          .send(registration)
          .expect(403)
      ).body,
    );
    expectCsrfRejected(
      (
        await request(app.getHttpServer())
          .post('/api/v1/auth/register')
          .set('X-CSRF-Token', csrfToken)
          .send(registration)
          .expect(403)
      ).body,
    );
    for (const operation of Object.values(users))
      expect(operation).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it.each([
    ['development', 'true'],
    ['development', '1'],
    ['test', 'true'],
    ['test', '1'],
  ])(
    'allows a tokenless write in %s with CSRF_DISABLED=%s',
    async (env, flag) => {
      vi.stubEnv('NODE_ENV', env);
      vi.stubEnv('CSRF_DISABLED', flag);

      await request(app.getHttpServer())
        .post('/api/v1/auth/register')
        .send(registration)
        .expect(201, { user: publicUser });
      expect(users.create).toHaveBeenCalledExactlyOnceWith(registration);
    },
  );

  it.each([
    ['production', 'true'],
    ['staging', '1'],
    [undefined, 'true'],
    ['preview', '1'],
    ['development', 'false'],
    ['test', undefined],
  ])(
    'requires a session token in %s with CSRF_DISABLED=%s',
    async (env, flag) => {
      vi.stubEnv('NODE_ENV', env);
      vi.stubEnv('CSRF_DISABLED', flag);

      const agent = request.agent(app.getHttpServer());
      const { body } = await bootstrap(agent);
      const register = () =>
        agent.post('/api/v1/auth/register').send(registration);

      expectCsrfRejected((await register().expect(403)).body);
      expect(users.create).not.toHaveBeenCalled();
      await register().set('X-CSRF-Token', body.csrfToken).expect(201, {
        user: publicUser,
      });
      expect(users.create).toHaveBeenCalledExactlyOnceWith(registration);
    },
  );

  it('registers a customer and returns structured validation errors without invoking the service', async () => {
    const agent = request.agent(app.getHttpServer());
    const {
      body: { csrfToken },
    } = await bootstrap(agent);
    await agent
      .post('/api/v1/auth/register')
      .set('X-CSRF-Token', csrfToken)
      .send(registration)
      .expect(201, { user: publicUser });
    expect(users.create).toHaveBeenCalledExactlyOnceWith(registration);
    expect(sendMail).toHaveBeenCalledOnce();
    await agent
      .post('/api/v1/auth/register')
      .set('X-CSRF-Token', csrfToken)
      .send({ ...registration, role: 'ADMIN' })
      .expect(400, {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          details: {
            fields: [
              {
                field: 'role',
                code: 'UNEXPECTED_FIELD',
                message: 'property role should not exist',
              },
            ],
          },
        },
      });
    expect(users.create).toHaveBeenCalledTimes(1);
    await agent.get('/api/v1/auth/me').expect(401);
    await agent.get('/api/v1/admin/users').expect(401);
    await agent.post('/api/auth/register').send(registration).expect(404);
    await agent.post('/api/v1/v1/auth/register').send(registration).expect(404);
  });

  it('rotates the login session and token, then logs out with an empty 204', async () => {
    const agent = request.agent(app.getHttpServer());
    const initial = await bootstrap(agent);
    const token = initial.body.csrfToken;
    const { email, password } = registration;
    await agent
      .post('/api/v1/auth/logout')
      .set('X-CSRF-Token', token)
      .expect(401);
    const login = await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', token)
      .send({ email, password })
      .expect(200, { user: { ...publicUser, isVerified: true } });
    expect(login.headers['set-cookie'][0].split(';')[0]).not.toBe(
      initial.headers['set-cookie'][0].split(';')[0],
    );
    expectCsrfRejected(
      (
        await agent
          .post('/api/v1/auth/logout')
          .set('X-CSRF-Token', token)
          .expect(403)
      ).body,
    );
    await agent
      .get('/api/v1/auth/me')
      .expect(200, { ...publicUser, isVerified: true });
    await agent.get('/api/v1/admin/users').expect(403);
    const {
      body: { csrfToken },
    } = await bootstrap(agent);
    expect(csrfToken).not.toBe(token);
    const logout = await agent
      .post('/api/v1/auth/logout')
      .set('X-CSRF-Token', csrfToken)
      .expect(204);
    expect(logout.text).toBe('');
    expect(logout.headers['set-cookie'][0]).toMatch(/^sid=;/);
    await agent.get('/api/v1/auth/me').expect(401);
  });

  it('returns the documented login and OTP errors without weakening single-use OTP', async () => {
    const agent = request.agent(app.getHttpServer());
    const {
      body: { csrfToken },
    } = await bootstrap(agent);
    const { email, password } = registration;
    users.findByEmailWithPassword.mockResolvedValueOnce(publicUser);
    const noLogin = await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send({ email, password })
      .expect(403);
    expect(noLogin.body.error.code).toBe('EMAIL_NOT_VERIFIED');
    const verify = (otp: string) =>
      agent
        .post('/api/v1/auth/verify-otp')
        .set('X-CSRF-Token', csrfToken)
        .send({ email, otp });
    await verify('000000').expect(400);
    expect(users.consumeOtp).not.toHaveBeenCalled();
    await verify('123456').expect(200, {
      message: 'Email verified successfully',
    });
    expect(users.consumeOtp).toHaveBeenCalledExactlyOnceWith(
      publicUser.id,
      otpHash,
    );
    users.findByEmailWithOtp.mockResolvedValue({
      ...publicUser,
      isVerified: true,
      otp: null,
    });
    const repeat = await verify('123456').expect(409);
    expect(repeat.body.error.code).toBe('EMAIL_ALREADY_VERIFIED');
    expect(users.consumeOtp).toHaveBeenCalledOnce();
  });

  it('returns the same resend acknowledgment for unknown, verified, and eligible accounts', async () => {
    const agent = request.agent(app.getHttpServer());
    const {
      body: { csrfToken },
    } = await bootstrap(agent);
    users.findByEmail.mockImplementation(async (email: string) => {
      if (email === 'unknown@example.com') return null;
      return {
        ...publicUser,
        email,
        isVerified: email === 'verified@example.com',
      };
    });
    for (const email of [
      'unknown@example.com',
      'verified@example.com',
      registration.email,
    ]) {
      await agent
        .post('/api/v1/auth/resend-otp')
        .set('X-CSRF-Token', csrfToken)
        .send({ email })
        .expect(200, genericAck);
    }
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledOnce());
    expect(users.issueOtpAfterDelivery).toHaveBeenCalledExactlyOnceWith(
      publicUser.id,
      { ttlMs: 600_000, cooldownMs: 60_000 },
      expect.any(Function),
    );
  });

  it('acknowledges resend even during cooldown or mail failure', async () => {
    const agent = request.agent(app.getHttpServer());
    const {
      body: { csrfToken },
    } = await bootstrap(agent);
    users.findByEmail.mockResolvedValue(publicUser);
    users.issueOtpAfterDelivery.mockResolvedValueOnce(undefined);
    sendMail.mockRejectedValueOnce(new Error('transport unavailable'));
    const resend = () =>
      agent
        .post('/api/v1/auth/resend-otp')
        .set('X-CSRF-Token', csrfToken)
        .send({ email: registration.email });
    await resend().expect(200, genericAck);
    await vi.waitFor(() =>
      expect(users.issueOtpAfterDelivery).toHaveBeenCalledOnce(),
    );
    expect(sendMail).not.toHaveBeenCalled();
    await resend().expect(200, genericAck);
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledOnce());
  });

  it('acknowledges resend without waiting for account lookup or delivery', async () => {
    const agent = request.agent(app.getHttpServer());
    const {
      body: { csrfToken },
    } = await bootstrap(agent);
    let finishLookup!: (result: null) => void;
    users.findByEmail.mockReturnValue(
      new Promise<null>((resolve) => {
        finishLookup = resolve;
      }),
    );

    try {
      await agent
        .post('/api/v1/auth/resend-otp')
        .set('X-CSRF-Token', csrfToken)
        .send({ email: registration.email })
        .timeout({ response: 2000 })
        .expect(200, genericAck);
      expect(users.findByEmail).toHaveBeenCalledOnce();
      expect(sendMail).not.toHaveBeenCalled();
    } finally {
      finishLookup(null);
    }
  });

  it('preserves retry headers and serializes real throttler failures as 429', async () => {
    const agent = request.agent(app.getHttpServer());
    const {
      body: { csrfToken },
    } = await bootstrap(agent);
    const resend = () =>
      agent
        .post('/api/v1/auth/resend-otp')
        .set('X-CSRF-Token', csrfToken)
        .send({ email: registration.email });
    for (let attempt = 0; attempt < 3; attempt++)
      await resend().expect(200, genericAck);
    const limited = await resend().expect(429, {
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: 'Too Many Requests',
        details: {},
      },
    });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    expect(users.findByEmail).toHaveBeenCalledTimes(3);
  });

  async function signInForAccount() {
    const agent = request.agent(app.getHttpServer());
    const initial = await bootstrap(agent);
    await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', initial.body.csrfToken)
      .send({ email: registration.email, password: registration.password })
      .expect(200);
    const authenticated = await bootstrap(agent);
    return { agent, token: authenticated.body.csrfToken as string };
  }

  it('enforces CSRF and membership before profile updates, including cache headers on errors', async () => {
    const me = '/api/v1/auth/me';
    const agent = request.agent(app.getHttpServer());
    const initial = await bootstrap(agent);
    await agent
      .patch(me)
      .send({ fullName: 'Updated Name' })
      .expect('Cache-Control', 'no-store')
      .expect(403);
    await agent
      .patch(me)
      .set('X-CSRF-Token', initial.body.csrfToken)
      .send({ fullName: 'Updated Name' })
      .expect('Cache-Control', 'no-store')
      .expect(401);
    expect(users.updateProfile).not.toHaveBeenCalled();
  });

  it('validates profile fields and returns the same bare shape as GET me', async () => {
    const me = '/api/v1/auth/me';
    const { agent, token } = await signInForAccount();
    const invalidUpdates = [
      {},
      [],
      { fullName: null },
      { phone: null },
      { fullName: '  ' },
      { phone: '123-4567' },
      { phone: 'phonehere' },
      { fullName: 'A' },
      { phone: '123456' },
      { phone: '1'.repeat(21) },
      ...[
        'email',
        'role',
        'id',
        'isVerified',
        'password',
        'extra',
        'constructor',
        '__proto__',
      ].map((key) => ({ fullName: 'Updated Name', [key]: 'forbidden' })),
    ];
    for (const body of invalidUpdates) {
      const { body: result } = await agent
        .patch(me)
        .set('X-CSRF-Token', token)
        .send(body)
        .expect('Cache-Control', 'no-store')
        .expect(400);
      expect(result.error.code).toBe('VALIDATION_ERROR');
    }
    const { body: malformed } = await agent
      .patch(me)
      .set('X-CSRF-Token', token)
      .type('json')
      .send('{')
      .expect('Cache-Control', 'no-store')
      .expect(400);
    expect(malformed.error.code).toBe('VALIDATION_ERROR');
    expect(users.updateProfile).not.toHaveBeenCalled();

    const updated = {
      ...publicUser,
      isVerified: true,
      fullName: 'Updated Name',
    };
    users.updateProfile.mockResolvedValue({ ...updated, credentialVersion: 1 });
    users.findByIdOrFail.mockResolvedValue(updated);
    const { body: profile } = await agent
      .patch(me)
      .set('X-CSRF-Token', token)
      .send({ fullName: updated.fullName })
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(users.updateProfile).toHaveBeenCalledWith(publicUser.id, 1, {
      fullName: updated.fullName,
    });
    const { body: retrieved } = await agent
      .get(me)
      .expect('Cache-Control', 'no-store')
      .expect(200);
    expect(profile).toEqual(updated);
    expect(retrieved).toEqual(profile);
    expect((await bootstrap(agent)).body.csrfToken).toBe(token);
  });

  it('blocks a revoked memory session and validates password DTOs before service calls', async () => {
    const { agent, token } = await signInForAccount();
    const change = '/api/v1/auth/change-password';
    const reset = '/api/v1/auth/reset-password';
    const forgot = '/api/v1/auth/forgot-password';
    const invalidPassword = 'Aa1!' + 'é'.repeat(35);
    for (const [path, payload] of [
      [
        change,
        {
          currentPassword: registration.password,
          newPassword: invalidPassword,
        },
      ],
      [
        reset,
        { email: registration.email, otp: '123456', newPassword: 'weak' },
      ],
      [
        reset,
        {
          email: registration.email,
          otp: '123456',
          newPassword: 'FixtureStrong2!',
          confirmPassword: 'FixtureStrong2!',
        },
      ],
    ] as const) {
      const { body } = await agent
        .post(path)
        .set('X-CSRF-Token', token)
        .send(payload)
        .expect('Cache-Control', 'no-store')
        .expect(400);
      expect(body.error.code).toBe('VALIDATION_ERROR');
    }
    await agent
      .post(forgot)
      .send({ email: registration.email })
      .expect('Cache-Control', 'no-store')
      .expect(403);
    await agent
      .post(reset)
      .send({})
      .expect('Cache-Control', 'no-store')
      .expect(403);
    expect(accountPasswords.change).not.toHaveBeenCalled();
    expect(accountPasswords.reset).not.toHaveBeenCalled();
    expect(accountPasswords.forgot).not.toHaveBeenCalled();

    users.findById.mockResolvedValue({
      ...publicUser,
      isVerified: true,
      credentialVersion: 2,
    });
    await agent
      .get('/api/v1/auth/me')
      .expect('Cache-Control', 'no-store')
      .expect(401);
    await agent
      .post(change)
      .set('X-CSRF-Token', token)
      .send({
        currentPassword: registration.password,
        newPassword: 'FixtureStrong2!',
      })
      .expect('Cache-Control', 'no-store')
      .expect(401);
  });

  it('serves Swagger with usable Auth examples and all implemented operations', async () => {
    const agent = request.agent(app.getHttpServer());
    await agent.get('/api/docs').expect(200);
    await agent.get('/api/v1/docs').expect(404);
    const { body } = await agent.get('/api/docs-json').expect(200);
    expect(body.servers).toEqual([expect.objectContaining({ url: '/api/v1' })]);
    expect(body.paths['/media/{key}'].servers).toEqual([{ url: '/' }]);
    expect(
      Object.fromEntries(
        Object.entries(body.paths).map(([path, operations]) => [
          path,
          Object.keys(operations as object).filter((key) =>
            [
              'get',
              'put',
              'post',
              'delete',
              'options',
              'head',
              'patch',
              'trace',
            ].includes(key),
          ),
        ]),
      ),
    ).toEqual({
      '/auth/csrf-token': ['get'],
      '/auth/register': ['post'],
      '/auth/verify-otp': ['post'],
      '/auth/resend-otp': ['post'],
      '/auth/login': ['post'],
      '/auth/logout': ['post'],
      '/auth/me': ['get', 'patch'],
      '/auth/change-password': ['post'],
      '/auth/forgot-password': ['post'],
      '/auth/reset-password': ['post'],
      '/admin/users': ['get'],
      '/admin/categories': ['get', 'post'],
      '/admin/categories/{id}': ['patch'],
      '/admin/products': ['get', 'post'],
      '/admin/products/{id}': ['get', 'patch'],
      '/admin/products/{id}/variants': ['post'],
      '/admin/variants/{id}': ['patch', 'delete'],
      '/media/{key}': ['get'],
      '/favorites': ['get'],
      '/favorites/products/{productId}': ['put', 'delete'],
      '/admin/products/{id}/images': ['post'],
      '/admin/products/{id}/images/{imageId}': ['delete'],
      '/categories': ['get', 'post'],
      '/categories/{id}': ['get', 'patch', 'delete'],
      '/custom-requests': ['post', 'get'],
      '/custom-requests/{id}': ['get', 'patch'],
      '/custom-requests/{id}/messages': ['get', 'post'],
      '/custom-requests/{id}/attachments/{attachmentId}/content': ['get'],
      '/admin/custom-requests': ['get'],
      '/admin/custom-requests/{id}': ['get', 'patch'],
      '/admin/custom-requests/{id}/messages': ['get', 'post'],
      '/admin/custom-requests/{id}/quotes': ['post'],
      '/quotes/{id}': ['get', 'patch'],
      '/quotes/{id}/shipping-preview': ['get'],
      '/orders': ['post', 'get'],
      '/orders/{id}': ['get', 'patch'],
      '/orders/{id}/payment-attempts': ['get', 'post'],
      '/admin/orders': ['get'],
      '/admin/orders/{id}': ['get', 'patch'],
      '/admin/analytics/overview': ['get'],
      '/notifications': ['get'],
      '/notifications/unread-count': ['get'],
      '/notifications/{id}/read': ['patch'],
      '/notifications/read-all': ['patch'],
      '/products': ['get'],
      '/products/{id}': ['get'],
    });

    const at = (path: string) => body.paths['/auth/' + path].post;
    const schemaProps = (path: string) => {
      const content = at(path).requestBody.content['application/json'];
      const ref = content.schema?.$ref as string | undefined;
      const schema = ref
        ? body.components.schemas[ref.split('/').at(-1)!]
        : content.schema;
      return schema.properties as Record<string, { example?: unknown }>;
    };

    expect(Object.keys(schemaProps('register')).sort()).toEqual([
      'email',
      'fullName',
      'password',
      'phone',
    ]);
    expect(Object.keys(schemaProps('login')).sort()).toEqual([
      'email',
      'password',
    ]);
    expect(schemaProps('register')).not.toHaveProperty('role');
    expect(schemaProps('register').fullName.example).toBe('Demo Customer');
    expect(schemaProps('register').email.example).toBe(
      'demo.customer@example.com',
    );
    expect(schemaProps('login').password.example).toBe(
      schemaProps('register').password.example,
    );

    expect(body.components.securitySchemes.CsrfToken).toMatchObject({
      type: 'apiKey',
      in: 'header',
      name: 'X-CSRF-Token',
    });
    expect(body.components.securitySchemes.SessionCookie).toMatchObject({
      type: 'apiKey',
      in: 'cookie',
      name: 'sid',
    });
    expect(body.paths['/auth/csrf-token'].get.security ?? []).toEqual([]);
    expect(body.paths['/auth/me'].get.security).toEqual([
      { SessionCookie: [] },
    ]);
    expect(at('register').security).toEqual([{ CsrfToken: [] }]);
    expect(at('logout').security).toEqual([
      { SessionCookie: [], CsrfToken: [] },
    ]);
    expect(at('logout').responses['204']).not.toHaveProperty('content');
    for (const path of [
      'register',
      'verify-otp',
      'resend-otp',
      'login',
      'logout',
    ]) {
      expect(at(path).security).toEqual([
        path === 'logout'
          ? { SessionCookie: [], CsrfToken: [] }
          : { CsrfToken: [] },
      ]);
      for (const parameter of at(path).parameters ?? []) {
        const definition = parameter.$ref
          ? body.components.parameters?.[parameter.$ref.split('/').at(-1)]
          : parameter;
        expect(definition).toBeDefined();
        expect(definition).not.toMatchObject({
          in: 'header',
          name: expect.stringMatching(/^x-csrf-token$/i),
        });
      }
    }
    const canonical = parse(
      await readFile(
        new URL('../docs/api/openapi.yaml', import.meta.url),
        'utf8',
      ),
    );
    for (const path of ['register', 'login', 'verify-otp', 'resend-otp']) {
      expect(
        canonical.paths['/auth/' + path].post.requestBody.content[
          'application/json'
        ].example,
      ).toEqual(at(path).requestBody.content['application/json'].example);
    }
    const issue = body.paths['/admin/custom-requests/{id}/quotes'].post;
    const getQuote = body.paths['/quotes/{id}'].get;
    expect(issue.security).toEqual([{ SessionCookie: [], CsrfToken: [] }]);
    expect(getQuote.security).toEqual([{ SessionCookie: [] }]);
    expect(issue.requestBody.content['application/json'].schema.$ref).toBe(
      '#/components/schemas/CreateQuoteInput',
    );
    expect(issue.responses['201'].content['application/json'].schema.$ref).toBe(
      '#/components/schemas/AdminQuote',
    );
    expect(
      getQuote.responses['200'].content['application/json'].schema.$ref,
    ).toBe('#/components/schemas/Quote');
    for (const name of ['CreateQuoteInput', 'AdminQuote', 'Quote']) {
      expect(body.components.schemas[name]).toEqual(
        canonical.components.schemas[name],
      );
    }
    const registerExample = {
      fullName: schemaProps('register').fullName.example,
      email: schemaProps('register').email.example,
      phone: schemaProps('register').phone.example,
      password: schemaProps('register').password.example,
    };
    const loginExample = {
      email: schemaProps('login').email.example,
      password: schemaProps('login').password.example,
    };

    const {
      body: { csrfToken },
    } = await bootstrap(agent);
    await agent
      .post('/api/v1/auth/register')
      .set('X-CSRF-Token', csrfToken)
      .send(registerExample)
      .expect(201);
    await agent
      .post('/api/v1/auth/login')
      .set('X-CSRF-Token', csrfToken)
      .send(loginExample)
      .expect(200);
  });
});
