import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { compare, hash } from 'bcrypt';
import request, { type Response } from 'supertest';
import { DataSource } from 'typeorm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { PasswordResetChallenge } from '../src/authentication/password-reset-challenge.entity.js';
import { UserRole } from '../src/authentication/roles/user-role.enum.js';
import { Order } from '../src/orders/order.entity.js';
import { User } from '../src/users/user.entity.js';
import { UsersService } from '../src/users/users.service.js';
import {
  createAuthFixtures,
  createPostgresHarness,
  csrfPath,
  fixtureShippingAddress,
  loginPath,
  raceWhileLocked,
} from './support/postgres-harness.js';

const authPath = '/api/v1/auth';
const paths = {
  me: authPath + '/me',
  change: authPath + '/change-password',
  forgot: authPath + '/forgot-password',
  reset: authPath + '/reset-password',
};
const generic = {
  message: 'If the account is eligible, a password reset code will be sent.',
};
const password = 'NewFixture123!';
const nextPassword = 'OtherFixture123!';
const redisPort = process.env.PRINT_IT_E2E_REDIS_PORT;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

describe.skipIf(!redisPort)(
  'account lifecycle with local PostgreSQL and Redis sessions',
  () => {
    let app: INestApplication;
    let dataSource: DataSource;
    let auth: Awaited<ReturnType<typeof createAuthFixtures>>;
    let testNumber = 0;
    const send =
      vi.fn<
        (email: {
          to: string;
          subject: string;
          text: string;
          html: string;
        }) => Promise<void>
      >();
    const harness = createPostgresHarness({
      sessionRedisPort: Number(redisPort),
      otpMailDelivery: { send },
    });

    beforeAll(async () => {
      const port = Number(redisPort);
      if (!Number.isInteger(port) || port < 1 || port > 65_535) {
        throw new Error(
          'Set PRINT_IT_E2E_REDIS_PORT to the disposable Redis service port',
        );
      }
      app = await harness.start();
      // Simulate separate client IPs through a trusted local proxy.
      app.getHttpAdapter().getInstance().set('trust proxy', 1);
      dataSource = app.get(DataSource);
      auth = await createAuthFixtures(app);
    }, 20_000);

    afterAll(() => harness.stop());

    beforeEach(() => {
      testNumber++;
      send.mockReset().mockResolvedValue(undefined);
    });

    function agent(ip = `127.0.0.${testNumber + 10}`) {
      return request.agent(app.getHttpServer()).set('X-Forwarded-For', ip);
    }

    async function csrf(client: ReturnType<typeof agent>) {
      const { body } = await client.get(csrfPath).expect(200);
      return body.csrfToken as string;
    }

    async function browser(ip?: string) {
      const client = agent(ip);
      return { client, token: await csrf(client) };
    }

    function login(
      client: ReturnType<typeof agent>,
      token: string,
      user: User,
      value: string = auth.password,
    ) {
      return client
        .post(loginPath)
        .set('X-CSRF-Token', token)
        .send({ email: user.email, password: value });
    }

    async function signIn(user: User, value: string = auth.password) {
      const { client, token } = await browser();
      await login(client, token, user, value).expect(200);
      return { client, token: await csrf(client) };
    }

    function forgot(
      { client, token }: Awaited<ReturnType<typeof browser>>,
      email: string,
    ) {
      return client
        .post(paths.forgot)
        .set('X-CSRF-Token', token)
        .send({ email });
    }

    function reset(
      { client, token }: Awaited<ReturnType<typeof browser>>,
      email: string,
      otp: string,
      value = password,
    ) {
      return client
        .post(paths.reset)
        .set('X-CSRF-Token', token)
        .send({ email, otp, newPassword: value });
    }

    function change(
      { client, token }: Awaited<ReturnType<typeof signIn>>,
      currentPassword: string = auth.password,
      newPassword = password,
    ) {
      return client
        .post(paths.change)
        .set('X-CSRF-Token', token)
        .send({ currentPassword, newPassword });
    }

    function challenges() {
      return dataSource.getRepository(PasswordResetChallenge);
    }

    async function receiveCode(user: User, previousChallengeId?: string) {
      await expect
        .poll(async () => {
          const challenge = await challenges().findOneBy({ userId: user.id });
          return (
            challenge?.delivered === true &&
            challenge.challengeId !== previousChallengeId
          );
        })
        .toBe(true);
      const mail = send.mock.calls
        .map(([message]) => message)
        .reverse()
        .find(
          ({ to, subject }) =>
            to === user.email &&
            subject === 'Your Print It password reset code',
        );
      const otp = mail?.text.match(/\b\d{6}\b/)?.[0];
      if (!otp || !mail?.html.includes(otp))
        throw new Error('Reset code missing from the mail double');
      return otp;
    }

    function clearedCookie(response: Response) {
      const cookies: unknown = response.headers['set-cookie'];
      return (
        Array.isArray(cookies) &&
        cookies.some(
          (cookie: unknown) =>
            typeof cookie === 'string' && cookie.startsWith('sid=;'),
        )
      );
    }

    it('updates only the session owner, preserves the CSRF token and order snapshot, and enforces unique phone writes', async () => {
      const owner = await auth.seedUser();
      owner.phone = '555-123-4567';
      await dataSource
        .getRepository(User)
        .update(owner.id, { phone: owner.phone });
      const other = await auth.seedUser();
      const first = await signIn(owner);
      const second = await signIn(other);
      const originalOrder = await dataSource.getRepository(Order).save({
        customerId: owner.id,
        source: 'CATALOG',
        shippingAddress: fixtureShippingAddress,
        subtotal: '5.00',
        shippingFee: '4.75',
        total: '9.75',
      });
      const patch = (session: typeof first, fields: object) =>
        session.client
          .patch(paths.me)
          .set('X-CSRF-Token', session.token)
          .send(fields);

      const profile = await patch(first, { fullName: 'Updated Owner' })
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(profile.body).toEqual({
        id: owner.id,
        fullName: 'Updated Owner',
        email: owner.email,
        phone: owner.phone,
        role: UserRole.CUSTOMER,
        isVerified: true,
        createdAt: owner.createdAt.toISOString(),
      });
      expect((await first.client.get(paths.me).expect(200)).body).toEqual(
        profile.body,
      );
      expect(await csrf(first.client)).toBe(first.token);
      expect(
        (await second.client.get(paths.me).expect(200)).body.fullName,
      ).toBe(other.fullName);
      expect(
        (
          await first.client
            .get(`/api/v1/orders/${originalOrder.id}`)
            .expect(200)
        ).body.shippingAddress,
      ).toEqual(fixtureShippingAddress);

      const conflict = await patch(first, { phone: other.phone }).expect(409);
      expect(conflict.body.error.code).toBe('PHONE_ALREADY_IN_USE');
      const sharedPhone = '+15550123456';
      const raced = await Promise.all([
        patch(first, { phone: sharedPhone }),
        patch(second, { phone: sharedPhone }),
      ]);
      expect(
        raced.map(({ status }) => status).sort((left, right) => left - right),
      ).toEqual([200, 409]);
      expect(raced.find(({ status }) => status === 409)?.body.error.code).toBe(
        'PHONE_ALREADY_IN_USE',
      );
      expect(
        await dataSource.getRepository(User).countBy({ phone: sharedPhone }),
      ).toBe(1);
    });

    it('changes the password through PostgreSQL, revokes both Redis sessions and any reset code, and requires login', async () => {
      const user = await auth.seedUser();
      const first = await signIn(user);
      const second = await signIn(user);
      const anonymous = await browser();
      const wrong = await change(first, 'IncorrectFixture123!').expect(400);
      expect(wrong.body.error.code).toBe('CURRENT_PASSWORD_INCORRECT');
      await forgot(anonymous, user.email).expect(202);
      const otp = await receiveCode(user);

      const response = await change(first)
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(response.body).toEqual({
        message: 'Password changed successfully',
      });
      expect(clearedCookie(response)).toBe(true);
      await first.client.get(paths.me).expect(401);
      await second.client.get('/api/v1/notifications').expect(401);
      expect(
        (await reset(anonymous, user.email, otp).expect(400)).body.error.code,
      ).toBe('INVALID_OR_EXPIRED_OTP');
      await login(anonymous.client, anonymous.token, user).expect(401);
      await login(anonymous.client, anonymous.token, user, password).expect(
        200,
      );
    }, 12_000);

    it('rejects an unchanged password and serializes two verified concurrent changes', async () => {
      const user = await auth.seedUser();
      const first = await signIn(user);
      const second = await signIn(user);
      await change(first).expect(200);
      const writer = await signIn(user, password);
      const peer = await signIn(user, password);
      const same = await change(writer, password, password).expect(400);
      expect(same.body.error.code).toBe('PASSWORD_UNCHANGED');

      const contenders = ['FirstFixtureChange1!', 'SecondFixtureChange2!'];
      const [a, b] = await raceWhileLocked(
        dataSource,
        (locker) =>
          locker.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [
            user.id,
          ]),
        [
          change(writer, password, contenders[0]),
          change(peer, password, contenders[1]),
        ],
      );
      expect([a.status, b.status].sort((left, right) => left - right)).toEqual([
        200, 401,
      ]);
      const saved = await dataSource
        .getRepository(User)
        .findOneByOrFail({ id: user.id });
      expect(saved.credentialVersion).toBe(user.credentialVersion + 2);
      await signIn(user, contenders[a.status === 200 ? 0 : 1]);
      await first.client.get(paths.me).expect(401);
      await second.client.get(paths.me).expect(401);
    }, 12_000);

    it('does not turn a concurrent old-password check into a valid protected session', async () => {
      const user = await auth.seedUser(UserRole.ADMIN);
      const writer = await signIn(user);
      const racing = await browser();
      const entered = deferred();
      const release = deferred();
      const service = app.get(UsersService);
      const spy = vi
        .spyOn(service, 'validatePassword')
        .mockImplementationOnce(async (snapshot, value) => {
          entered.resolve();
          await release.promise;
          return compare(value, snapshot.passwordHash);
        });
      const pending = Promise.resolve(
        login(racing.client, racing.token, user).expect(200),
      );
      try {
        await entered.promise;
        await change(writer).expect(200);
      } finally {
        release.resolve();
        await pending;
        spy.mockRestore();
      }
      await racing.client.get('/api/v1/admin/users').expect(401);
      const fresh = await signIn(user, password);
      await fresh.client.get('/api/v1/admin/users').expect(200);
    }, 12_000);

    it('acknowledges every account state while mail is blocked and revokes a pending challenge on change', async () => {
      const user = await auth.seedUser();
      const unverified = await auth.seedUser(UserRole.CUSTOMER, false);
      const anonymous = await browser();
      const writer = await signIn(user);
      const releaseMail = deferred();
      send.mockImplementationOnce(() => releaseMail.promise);

      try {
        for (const email of [
          user.email,
          'missing@example.test',
          unverified.email,
        ]) {
          const response = await forgot(anonymous, email)
            .timeout({ deadline: 1500 })
            .expect('Cache-Control', 'no-store')
            .expect(202);
          expect(response.body).toEqual(generic);
        }
        await expect.poll(() => send.mock.calls.length).toBe(1);
        const pending = await challenges().findOneByOrFail({ userId: user.id });
        expect(pending.delivered).toBe(false);
        expect(await challenges().existsBy({ userId: unverified.id })).toBe(
          false,
        );
        await change(writer).timeout({ deadline: 2500 }).expect(200);
      } finally {
        releaseMail.resolve();
      }
      const closed = await challenges().findOneOrFail({
        where: { userId: user.id },
        select: { codeDigest: true, delivered: true },
      });
      expect(closed.codeDigest === null && closed.delivered === false).toBe(
        true,
      );
    }, 12_000);

    it('allows exactly one concurrent reset, clears its signed-in cookie, and revokes other clients', async () => {
      const user = await auth.seedUser();
      const first = await signIn(user);
      const second = await signIn(user);
      const anonymous = await browser();
      // A duplicate request while the user is locked must reserve only one challenge.
      const issued = await Promise.all([
        forgot(anonymous, user.email),
        forgot(anonymous, user.email.toUpperCase()),
      ]);
      expect(issued.map(({ status }) => status)).toEqual([202, 202]);
      const otp = await receiveCode(user);
      expect(send.mock.calls.length).toBe(1);

      const result = await reset(first, user.email, otp)
        .expect('Cache-Control', 'no-store')
        .expect(200);
      expect(clearedCookie(result)).toBe(true);
      expect(result.body).toEqual({ message: 'Password reset successfully' });
      await second.client.get(paths.me).expect(401);
      await first.client.get(paths.me).expect(401);
      const reused = await reset(anonymous, user.email, otp).expect(400);
      expect(reused.body.error.code).toBe('INVALID_OR_EXPIRED_OTP');
      await forgot(anonymous, user.email).expect(202, generic);
      await login(anonymous.client, anonymous.token, user).expect(401);
      await signIn(user, password);

      const concurrent = await auth.seedUser();
      await forgot(anonymous, concurrent.email).expect(202);
      const concurrentOtp = await receiveCode(concurrent);
      expect(
        send.mock.calls.filter(([message]) => message.to === user.email).length,
      ).toBe(1);
      const rival = await browser();
      const [a, b] = await raceWhileLocked(
        dataSource,
        (locker) =>
          locker.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [
            concurrent.id,
          ]),
        [
          reset(anonymous, concurrent.email, concurrentOtp),
          reset(rival, concurrent.email, concurrentOtp, nextPassword),
        ],
      );
      expect([a.status, b.status].sort((left, right) => left - right)).toEqual([
        200, 400,
      ]);
      expect((a.status === 400 ? a : b).body.error.code).toBe(
        'INVALID_OR_EXPIRED_OTP',
      );
      await anonymous.client.get(paths.me).expect(401);
      await rival.client.get(paths.me).expect(401);
      await signIn(concurrent, a.status === 200 ? password : nextPassword);
    }, 20_000);

    it('keeps verification separate and rejects expired, undelivered and unverified codes', async () => {
      const user = await auth.seedUser();
      const pending = await auth.seedUser(UserRole.CUSTOMER, false);
      const session = await browser();
      await forgot(session, user.email).expect(202);
      const otp = await receiveCode(user);
      const registrationOtp = otp === '000000' ? '000001' : '000000';
      await dataSource.getRepository(User).update(pending.id, {
        otp: await hash(registrationOtp, 4),
        otpExpiresAt: new Date(Date.now() + 120_000),
      });
      for (const [email, code] of [
        [pending.email, registrationOtp],
        [user.email, registrationOtp],
      ]) {
        const result = await reset(session, email, code).expect(400);
        expect(result.body.error.code).toBe('INVALID_OR_EXPIRED_OTP');
      }
      await session.client
        .post(authPath + '/verify-otp')
        .set('X-CSRF-Token', session.token)
        .send({ email: pending.email, otp })
        .expect(400);
      expect(
        (
          await dataSource
            .getRepository(User)
            .findOneByOrFail({ id: pending.id })
        ).isVerified,
      ).toBe(false);
      await session.client
        .post(authPath + '/verify-otp')
        .set('X-CSRF-Token', session.token)
        .send({ email: pending.email, otp: registrationOtp })
        .expect(200);

      await challenges().update(user.id, {
        issuedAt: () => "clock_timestamp() - interval '11 minutes'",
        expiresAt: () => "clock_timestamp() - interval '1 minute'",
      });
      expect(
        (await reset(session, user.email, otp).expect(400)).body.error.code,
      ).toBe('INVALID_OR_EXPIRED_OTP');

      send.mockRejectedValueOnce(new Error('Controlled delivery failure'));
      await forgot(session, user.email).expect(202, generic);
      await expect.poll(() => send.mock.calls.length).toBe(2);
      const { text } = send.mock.calls[1][0];
      const failed = text.match(/\b\d{6}\b/)?.[0];
      if (!failed) throw new Error('Mail double did not capture a code');
      expect(
        (await reset(session, user.email, failed).expect(400)).body.error.code,
      ).toBe('INVALID_OR_EXPIRED_OTP');
    });

    it('enforces resend cooldown, five wrong guesses per code, and the account reset budget across resends', async () => {
      const user = await auth.seedUser();
      const session = await browser();
      const anotherIp = await browser('127.0.1.200');
      await forgot(session, user.email).expect(202);
      const otp = await receiveCode(user);
      const { challengeId } = await challenges().findOneByOrFail({
        userId: user.id,
      });
      await forgot(session, user.email.toUpperCase()).expect(202, generic);
      const wrong = otp === '000000' ? '000001' : '000000';
      for (let attempt = 0; attempt < 5; attempt++) {
        expect(
          (await reset(session, user.email, wrong).expect(400)).body.error.code,
        ).toBe('INVALID_OR_EXPIRED_OTP');
      }
      const exhausted = await challenges().findOneByOrFail({ userId: user.id });
      expect(exhausted.challengeId).toBe(challengeId);
      expect(exhausted.attempts).toBe(5);
      await reset(session, user.email, otp).expect(400);
      expect(send.mock.calls.length).toBe(1);

      await challenges().update(user.id, {
        issuedAt: () => "clock_timestamp() - interval '61 seconds'",
      });
      await forgot(anotherIp, user.email).expect(202);
      const replacement = await receiveCode(user, challengeId);
      const wrongReplacement = replacement === '000000' ? '000001' : '000000';
      for (let attempt = 0; attempt < 4; attempt++) {
        await reset(
          anotherIp,
          user.email.toUpperCase(),
          wrongReplacement,
        ).expect(400);
      }
      expect(
        (await reset(anotherIp, user.email, replacement).expect(429)).body.error
          .code,
      ).toBe('RATE_LIMIT_EXCEEDED');
      expect(
        (await challenges().findOneByOrFail({ userId: user.id })).attempts,
      ).toBe(4);
    });

    it('applies request quotas to both normalized known and unknown accounts as well as IPs', async () => {
      const user = await auth.seedUser();
      const unknown = 'not-registered@example.test';
      for (const [index, email] of [user.email, unknown].entries()) {
        for (let attempt = 0; attempt <= 5; attempt++) {
          const session = await browser(`127.0.${index + 2}.${attempt + 1}`);
          const address =
            attempt % 2 === 0 ? email : ` ${email.toUpperCase()} `;
          const response = await forgot(session, address).expect(
            attempt < 5 ? 202 : 429,
          );
          if (attempt < 5) expect(response.body).toEqual(generic);
          else expect(response.body.error.code).toBe('RATE_LIMIT_EXCEEDED');
        }
      }
      const session = await browser();
      for (let attempt = 0; attempt <= 10; attempt++) {
        await forgot(session, `unknown-${attempt}@example.test`).expect(
          attempt < 10 ? 202 : 429,
        );
        const { body } = await reset(
          session,
          attempt % 2 === 0 ? unknown : unknown.toUpperCase(),
          '123456',
        ).expect(attempt < 10 ? 400 : 429);
        expect(body.error.code).toBe(
          attempt < 10 ? 'INVALID_OR_EXPIRED_OTP' : 'RATE_LIMIT_EXCEEDED',
        );
      }
      await receiveCode(user);
      expect(send.mock.calls.length).toBe(1);
    });

    it('rolls back challenge consumption and session revocation if the credential write fails', async () => {
      const user = await auth.seedUser();
      const existing = await signIn(user);
      const anonymous = await browser();
      await forgot(anonymous, user.email).expect(202);
      const otp = await receiveCode(user);
      await dataSource.query(`
      CREATE FUNCTION e2e_reject_password_write() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Controlled credential write failure'; END;
      $$;
      CREATE TRIGGER e2e_reject_password_write BEFORE UPDATE OF password_hash ON users
        FOR EACH ROW EXECUTE FUNCTION e2e_reject_password_write();
    `);
      try {
        await reset(anonymous, user.email, otp)
          .expect('Cache-Control', 'no-store')
          .expect(500);
        await existing.client.get(paths.me).expect(200);
        expect(
          await challenges().existsBy({ userId: user.id, delivered: true }),
        ).toBe(true);
        expect(
          (
            await dataSource
              .getRepository(User)
              .findOneByOrFail({ id: user.id })
          ).credentialVersion,
        ).toBe(user.credentialVersion);
      } finally {
        await dataSource.query(
          'DROP TRIGGER e2e_reject_password_write ON users; DROP FUNCTION e2e_reject_password_write();',
        );
      }
      await reset(anonymous, user.email, otp).expect(200);
      await existing.client.get(paths.me).expect(401);
    }, 12_000);
  },
);
