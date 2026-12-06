import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const source = readFileSync(
  new URL('../integrations/apps-script/Code.gs', import.meta.url),
  'utf8',
);
const secret = 'ab'.repeat(32);
const message = {
  secret,
  to: 'demo+otp@example.test',
  subject: 'Your verification code',
  text: 'Test message',
  html: '<p>Test message</p>',
};

function setup(storedSecret: string | null = secret) {
  const sendEmail = vi.fn();
  const doPost = runInNewContext(source + '\ndoPost', {
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => storedSecret }),
    },
    MailApp: { sendEmail },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (body: string) => ({ setMimeType: () => body }),
    },
  }) as (event: unknown) => string;

  function post(contents: string, type = 'application/json') {
    return JSON.parse(
      doPost({
        postData: { contents, type, length: Buffer.byteLength(contents) },
      }),
    ) as { ok: boolean };
  }
  return { post, sendEmail };
}

describe('Apps Script OTP web app', () => {
  it.each(['Your verification code', 'Your Print It password reset code'])(
    'allows the exact OTP subject %s and confirms delivery',
    (subject) => {
      const { post, sendEmail } = setup();
      expect(post(JSON.stringify({ ...message, subject }))).toEqual({
        ok: true,
      });
      expect(sendEmail).toHaveBeenCalledExactlyOnceWith({
        to: message.to,
        subject,
        body: message.text,
        htmlBody: message.html,
        name: 'Print It',
      });
    },
  );

  it.each([
    { secret: 'cd'.repeat(32) },
    { to: 'demo@example.test,other@example.test' },
    { to: 'Demo <demo@example.test>' },
    { to: 'demo@example.test\r\nBcc: other@example.test' },
    { to: 'demo@example.test\n' },
    { subject: 'Verification\nBcc: other@example.test' },
    { subject: 'Arbitrary subject' },
    { subject: 'Your Print It password reset code ' },
    { subject: 'Your Print It password reset code', secret: 'cd'.repeat(32) },
    {
      subject: 'Your Print It password reset code',
      to: 'one@example.test,two@example.test',
    },
    { html: '' },
    { text: 'x'.repeat(513) },
    { html: 'é'.repeat(8192) },
    { bcc: 'other@example.test' },
  ])('rejects invalid mail or authentication without sending', (override) => {
    const { post, sendEmail } = setup();
    expect(post(JSON.stringify({ ...message, ...override }))).toEqual({
      ok: false,
    });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('rejects missing configuration, malformed JSON and other content types', () => {
    const unconfigured = setup(null);
    expect(unconfigured.post(JSON.stringify(message))).toEqual({ ok: false });
    expect(unconfigured.sendEmail).not.toHaveBeenCalled();

    const { post, sendEmail } = setup();
    expect(post('{')).toEqual({ ok: false });
    expect(post(JSON.stringify(message), 'text/plain')).toEqual({ ok: false });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('reports MailApp failures as a generic failure', () => {
    const { post, sendEmail } = setup();
    sendEmail.mockImplementation(() => {
      throw new Error('MailApp error');
    });
    expect(post(JSON.stringify(message))).toEqual({ ok: false });
  });
});
