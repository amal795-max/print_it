import type { MailerService } from '@nestjs-modules/mailer';
import { ConfigService } from '@nestjs/config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OtpMailDeliveryService } from './otp-mail-delivery.service.js';

const endpoint = 'https://script.google.com/macros/s/demo-id/exec';
const redirect = 'https://script.googleusercontent.com/macros/echo?key=demo';
const secret = 'ab'.repeat(32);
const hosted = {
  MAIL_PROVIDER: 'apps_script',
  MAIL_APPS_SCRIPT_URL: endpoint,
  MAIL_APPS_SCRIPT_SECRET: secret,
};
const message = {
  to: 'demo@example.test',
  subject: 'Your verification code',
  text: 'Test message',
  html: '<p>Test message</p>',
};

function setup(config: Record<string, string | undefined> = hosted) {
  const sendMail = vi.fn().mockResolvedValue(undefined);
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('MAIL_PROVIDER', undefined);
  const settings = new ConfigService(config);
  const delivery = new OtpMailDeliveryService(settings, {
    sendMail,
  } as unknown as MailerService);
  return { delivery, fetch, sendMail };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('OTP mail delivery', () => {
  it.each([{}, { MAIL_PROVIDER: 'smtp' }])(
    'selects SMTP for %j',
    async (config) => {
      const { delivery, fetch, sendMail } = setup(config);
      await delivery.send(message);
      expect(sendMail).toHaveBeenCalledExactlyOnceWith(message);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['smtp', 'apps_script'])(
    'delivers the dedicated reset email via %s',
    async (provider) => {
      const { delivery, fetch, sendMail } = setup({
        ...hosted,
        MAIL_PROVIDER: provider,
      });
      const reset = {
        ...message,
        subject: 'Your Print It password reset code',
      };
      fetch.mockResolvedValueOnce(Response.json({ ok: true }));
      await delivery.send(reset);

      if (provider === 'smtp') {
        expect(sendMail).toHaveBeenCalledExactlyOnceWith(reset);
        expect(fetch).not.toHaveBeenCalled();
      } else {
        expect(fetch).toHaveBeenCalledOnce();
        expect(
          fetch.mock.calls[0][1]?.body === JSON.stringify({ ...reset, secret }),
        ).toBe(true);
        expect(sendMail).not.toHaveBeenCalled();
      }
    },
  );

  it.each([302, 303])(
    'retrieves the Apps Script result after a %i',
    async (status) => {
      const { delivery, fetch, sendMail } = setup();
      fetch
        .mockResolvedValueOnce(Response.redirect(redirect, status))
        .mockResolvedValueOnce(Response.json({ ok: true }));

      await delivery.send(message);

      const [post, get] = fetch.mock.calls;
      expect(post[0]).toEqual(new URL(endpoint));
      expect(post[1]).toMatchObject({
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...message, secret }),
      });
      expect(get[0]).toEqual(new URL(redirect));
      expect(get[1]).toEqual({
        method: 'GET',
        redirect: 'manual',
        signal: post[1]?.signal,
      });
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(sendMail).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ MAIL_PROVIDER: 'other' }, 'MAIL_PROVIDER'],
    [{ MAIL_APPS_SCRIPT_URL: '' }, 'MAIL_APPS_SCRIPT_URL'],
    [
      { MAIL_APPS_SCRIPT_URL: endpoint.replace('https:', 'http:') },
      'MAIL_APPS_SCRIPT_URL',
    ],
    [
      { MAIL_APPS_SCRIPT_URL: endpoint.replace('/exec', '/dev') },
      'MAIL_APPS_SCRIPT_URL',
    ],
    [
      {
        MAIL_APPS_SCRIPT_URL: endpoint.replace(
          'script.google.com',
          'script.google.com.example.test',
        ),
      },
      'MAIL_APPS_SCRIPT_URL',
    ],
    [{ MAIL_APPS_SCRIPT_SECRET: '' }, 'MAIL_APPS_SCRIPT_SECRET'],
    [{ MAIL_APPS_SCRIPT_SECRET: 'short' }, 'MAIL_APPS_SCRIPT_SECRET'],
  ])('rejects invalid configuration %j', async (override, variable) => {
    const { delivery, fetch, sendMail } = setup({ ...hosted, ...override });
    await expect(delivery.send(message)).rejects.toThrow(variable);
    expect(fetch).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it.each([
    Response.json({ ok: false }),
    Response.json({ ok: 'true' }),
    Response.json(null),
    new Response('invalid', {
      headers: { 'Content-Type': 'application/json' },
    }),
    new Response('<html>Sign in</html>', {
      headers: { 'Content-Type': 'text/html' },
    }),
    Response.json({ ok: true }, { status: 500 }),
    Response.redirect('https://accounts.google.com/', 302),
    Response.redirect(redirect.replace('https:', 'http:'), 302),
    Response.redirect(redirect.replace('/macros/echo', '/other'), 302),
    Response.redirect(redirect, 307),
  ])('rejects an unsuccessful or unexpected response', async (response) => {
    const { delivery, fetch, sendMail } = setup();
    fetch.mockResolvedValueOnce(response);
    await expect(delivery.send(message)).rejects.toThrow();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('rejects a second redirect', async () => {
    const { delivery, fetch } = setup();
    fetch.mockImplementation(async () => Response.redirect(redirect, 302));
    await expect(delivery.send(message)).rejects.toThrow(
      'Invalid Apps Script response',
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects oversized requests before calling Google', async () => {
    const { delivery, fetch } = setup();
    await expect(
      delivery.send({ ...message, html: 'é'.repeat(8192) }),
    ).rejects.toThrow('OTP email request is too large');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('aborts a stalled GET with the deadline shared by both requests', async () => {
    const timeout = new AbortController();
    const deadline = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(timeout.signal);
    const { delivery, fetch } = setup();
    fetch
      .mockResolvedValueOnce(Response.redirect(redirect, 302))
      .mockImplementationOnce(
        (_url, options) =>
          new Promise((_resolve, reject) => {
            options?.signal?.addEventListener(
              'abort',
              () => {
                reject(new Error('Request aborted'));
              },
              { once: true },
            );
          }),
      );
    const attempt = expect(delivery.send(message)).rejects.toThrow(
      'Request aborted',
    );
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(deadline).toHaveBeenCalledExactlyOnceWith(15_000);
    expect(fetch.mock.calls[0][1]?.signal).toBe(timeout.signal);
    expect(fetch.mock.calls[1][1]?.signal).toBe(timeout.signal);
    timeout.abort();
    await attempt;
  });
});
