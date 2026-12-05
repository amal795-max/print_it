import type { MailerService } from '@nestjs-modules/mailer';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { FindOperator, type FindOptionsWhere, type Repository } from 'typeorm';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import type { User } from '../../users/user.entity.js';
import { UsersService } from '../../users/users.service.js';
import { OtpMailDeliveryService } from './otp-mail-delivery.service.js';
import { OtpService } from './otp.service.js';

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<void>((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
}

function issuanceHarness(
  otp: string | null,
  config = new ConfigService({ MAIL_PROVIDER: 'smtp' }),
) {
  const clock = { now: Date.now() };
  const row = {
    id: 'user-id',
    email: 'user@example.com',
    isVerified: false,
    otp,
    otpExpiresAt: otp ? new Date(clock.now + 540_000) : null,
  };
  let lock: ReturnType<typeof deferred> | undefined;
  let active = 0;

  // Model one PostgreSQL row and its advisory lock. The SQL predicates are
  // also checked independently against the real TypeORM query builders.
  const createQueryBuilder = () => {
    let where: FindOptionsWhere<User>;
    let nextHash: string;
    let ttl: number;
    const builder = {
      addSelect: () => builder,
      update: () => builder,
      where: (criteria: FindOptionsWhere<User>) => {
        where = criteria;
        return builder;
      },
      set: (values: { otp: string }) => {
        nextHash = values.otp;
        return builder;
      },
      setParameter: (_key: string, value: number) => {
        ttl = value;
        return builder;
      },
      getOne: async () => {
        if (where.isVerified === false && row.isVerified) return null;
        if (
          where.otp instanceof FindOperator &&
          where.otp.type === 'isNull' &&
          row.otp !== null
        )
          return null;
        const expiry = where.otpExpiresAt;
        if (expiry instanceof FindOperator && row.otpExpiresAt) {
          if (expiry.type === 'isNull') return null;
          const remainingMs = expiry.objectLiteralParameters?.remainingMs;
          if (row.otpExpiresAt.getTime() > clock.now + remainingMs) return null;
        }
        return { ...row };
      },
      execute: async () => {
        const expectedHash =
          where.otp instanceof FindOperator ? null : where.otp;
        if (row.isVerified || row.otp !== expectedHash) return { affected: 0 };
        Object.assign(row, {
          otp: nextHash,
          otpExpiresAt: new Date(clock.now + ttl),
        });
        return { affected: 1 };
      },
    };
    return builder;
  };

  const query = vi.fn(async (sql: string) => {
    if (sql.includes('pg_try_advisory_xact_lock') && lock)
      return [{ acquired: false }];
    while (lock) await lock.promise;
    lock = deferred();
    return [{ acquired: true }];
  });
  const manager = {
    transaction: async (
      _isolation: string,
      work: (manager: unknown) => Promise<void>,
    ) => {
      active++;
      let held: typeof lock;
      try {
        await work({
          getRepository: () => ({ createQueryBuilder }),
          query: async (sql: string) => {
            const result = await query(sql);
            if (result[0].acquired) held = lock;
            return result;
          },
        });
      } finally {
        if (held) {
          lock = undefined;
          held.resolve();
        }
        active--;
      }
    },
  };
  const update = vi.fn(
    async (where: FindOptionsWhere<User>, values: Partial<User>) => {
      if (
        row.isVerified ||
        where.otp !== row.otp ||
        !row.otpExpiresAt ||
        row.otpExpiresAt.getTime() <= clock.now
      )
        return { affected: 0 };
      Object.assign(row, values);
      return { affected: 1 };
    },
  );
  const repository = {
    manager,
    createQueryBuilder,
    update,
    findOne: () => ({ ...row }),
  } as unknown as Repository<User>;
  const sendMail = vi
    .fn<(options: { to: string; text: string }) => Promise<void>>()
    .mockResolvedValue(undefined);
  const mailDelivery = new OtpMailDeliveryService(config, {
    sendMail,
  } as unknown as MailerService);
  const service = new OtpService(new UsersService(repository), mailDelivery);
  return {
    clock,
    row,
    sendMail,
    query,
    service,
    resend: () => service.resend({ email: row.email }),
    issueInitial: () => service.issueForUser({ ...row } as User),
    waitForIdle: () => vi.waitFor(() => expect(active).toBe(0)),
  };
}

describe('OTP email issuance', () => {
  let oldHash: string;
  beforeAll(async () => {
    oldHash = await bcrypt.hash('123456', 4);
  });
  beforeEach(() => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('activates a successful resend and starts cooldown at activation', async () => {
    const harness = issuanceHarness(oldHash);
    const smtp = deferred();
    harness.sendMail.mockReturnValueOnce(smtp.promise);
    await harness.resend();
    await vi.waitFor(() => expect(harness.sendMail).toHaveBeenCalledOnce());
    expect(harness.row.otp).toBe(oldHash);
    harness.clock.now += 5000;
    smtp.resolve();
    await harness.waitForIdle();

    const code = harness.sendMail.mock.calls[0][0].text.match(/\b\d{6}\b/)![0];
    expect(harness.row.otp).not.toBe(oldHash);
    await expect(bcrypt.compare(code, harness.row.otp!)).resolves.toBe(true);
    expect(harness.row.otpExpiresAt?.getTime()).toBe(
      harness.clock.now + 600_000,
    );
    harness.clock.now += 59_999;
    await harness.resend();
    await harness.waitForIdle();
    expect(harness.sendMail).toHaveBeenCalledOnce();
    harness.clock.now += 1;
    await harness.resend();
    await harness.waitForIdle();
    expect(harness.sendMail).toHaveBeenCalledTimes(2);
  });

  it('preserves a usable OTP and its original cooldown after SMTP rejection', async () => {
    const harness = issuanceHarness(oldHash);
    const expiry = harness.row.otpExpiresAt;
    harness.sendMail.mockRejectedValueOnce(new Error('SMTP rejected'));
    const acknowledgment = await harness.resend();
    await harness.waitForIdle();
    expect(harness.sendMail).toHaveBeenCalledOnce();
    expect(harness.row).toMatchObject({
      otp: oldHash,
      otpExpiresAt: expiry,
      isVerified: false,
    });
    await expect(bcrypt.compare('123456', harness.row.otp!)).resolves.toBe(
      true,
    );

    await expect(harness.resend()).resolves.toEqual(acknowledgment);
    await harness.waitForIdle();
    expect(harness.sendMail).toHaveBeenCalledTimes(2);
    expect(harness.row.otp).not.toBe(oldHash);
  });

  it('activates a hosted OTP only after Apps Script confirms delivery', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(Response.json({ ok: false }))
      .mockResolvedValueOnce(Response.json({ ok: true }));
    vi.stubGlobal('fetch', fetch);
    const harness = issuanceHarness(
      null,
      new ConfigService({
        MAIL_PROVIDER: 'apps_script',
        MAIL_APPS_SCRIPT_URL: 'https://script.google.com/macros/s/demo-id/exec',
        MAIL_APPS_SCRIPT_SECRET: 'ab'.repeat(32),
      }),
    );

    await expect(harness.issueInitial()).rejects.toMatchObject({ status: 503 });
    expect(harness.row.otp).toBeNull();
    expect(harness.row.otpExpiresAt).toBeNull();

    await harness.issueInitial();
    expect(harness.row.otp).toEqual(expect.any(String));
    expect(harness.row.otpExpiresAt?.getTime()).toBe(
      harness.clock.now + 600_000,
    );
    expect(harness.sendMail).not.toHaveBeenCalled();
  });

  it('allows only one delivery while concurrent resends overlap', async () => {
    const harness = issuanceHarness(oldHash);
    const smtp = deferred();
    harness.sendMail.mockReturnValueOnce(smtp.promise);
    await harness.resend();
    await vi.waitFor(() => expect(harness.sendMail).toHaveBeenCalledOnce());
    await harness.resend();
    await vi.waitFor(() => expect(harness.query).toHaveBeenCalledTimes(2));
    smtp.resolve();
    await harness.waitForIdle();
    expect(harness.sendMail).toHaveBeenCalledOnce();
  });

  it.each(['delivered', 'rejected'] as const)(
    'handles registration waiting for a resend that is %s',
    async (outcome) => {
      const harness = issuanceHarness(null);
      const smtp = deferred();
      harness.sendMail.mockReturnValueOnce(smtp.promise);
      await harness.resend();
      await vi.waitFor(() => expect(harness.sendMail).toHaveBeenCalledOnce());
      const initial = harness.issueInitial();
      await vi.waitFor(() => expect(harness.query).toHaveBeenCalledTimes(2));

      if (outcome === 'delivered') smtp.resolve();
      else smtp.reject(new Error('SMTP rejected'));
      await initial;
      await harness.waitForIdle();

      expect(harness.sendMail).toHaveBeenCalledTimes(
        outcome === 'delivered' ? 1 : 2,
      );
      const finalMail = harness.sendMail.mock.lastCall![0];
      const code = finalMail.text.match(/\b\d{6}\b/)![0];
      await expect(bcrypt.compare(code, harness.row.otp!)).resolves.toBe(true);
    },
  );

  it('skips resend if initial registration already holds the issuance lock', async () => {
    const harness = issuanceHarness(null);
    const smtp = deferred();
    harness.sendMail.mockReturnValueOnce(smtp.promise);
    const initial = harness.issueInitial();
    await vi.waitFor(() => expect(harness.sendMail).toHaveBeenCalledOnce());
    await harness.resend();
    await vi.waitFor(() => expect(harness.query).toHaveBeenCalledTimes(2));
    smtp.resolve();
    await initial;
    await harness.waitForIdle();
    expect(harness.sendMail).toHaveBeenCalledOnce();
  });

  it.each(['delivered', 'rejected'] as const)(
    'preserves verification if the in-flight resend is %s',
    async (outcome) => {
      const harness = issuanceHarness(oldHash);
      const smtp = deferred();
      harness.sendMail.mockReturnValueOnce(smtp.promise);
      await harness.resend();
      await vi.waitFor(() => expect(harness.sendMail).toHaveBeenCalledOnce());
      await expect(
        harness.service.verify({ email: harness.row.email, otp: '123456' }),
      ).resolves.toEqual({
        message: 'Email verified successfully',
      });
      if (outcome === 'delivered') smtp.resolve();
      else smtp.reject(new Error('SMTP rejected'));
      await harness.waitForIdle();
      expect(harness.row).toMatchObject({
        isVerified: true,
        otp: null,
        otpExpiresAt: null,
      });
    },
  );

  it('does not overwrite a different hash observed after SMTP starts', async () => {
    const harness = issuanceHarness(oldHash);
    const smtp = deferred();
    harness.sendMail.mockReturnValueOnce(smtp.promise);
    await harness.resend();
    await vi.waitFor(() => expect(harness.sendMail).toHaveBeenCalledOnce());
    const newer = {
      otp: await bcrypt.hash('654321', 4),
      otpExpiresAt: new Date(harness.clock.now + 1_000),
    };
    Object.assign(harness.row, newer);
    smtp.resolve();
    await harness.waitForIdle();
    expect(harness.row).toMatchObject(newer);
  });
});
