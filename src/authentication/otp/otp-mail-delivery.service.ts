import { setTimeout as delay } from 'node:timers/promises';
import { MailerService } from '@nestjs-modules/mailer';
import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface OtpEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

interface AppsScriptConfig {
  endpoint: URL;
  secret: string;
}

const deliveryTimeoutMs = 15_000;
const maxRequestBytes = 16_384;
const jsonMimeType = 'application/json';

@Injectable()
export class OtpMailDeliveryService {
  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly mailer?: MailerService,
  ) {}

  async send(message: OtpEmail): Promise<void> {
    const provider = this.config.get<string>('MAIL_PROVIDER', 'smtp');
    if (provider === 'apps_script') {
      await this.sendViaAppsScript(this.getAppsScriptConfig(), message);
      return;
    }
    if (provider !== 'smtp') {
      throw new Error('MAIL_PROVIDER must be smtp or apps_script');
    }

    if (!this.mailer) throw new Error('SMTP mailer is unavailable');

    const deadline = new AbortController();
    try {
      await Promise.race([
        this.mailer.sendMail(message),
        delay(deliveryTimeoutMs, undefined, { signal: deadline.signal }).then(
          () => {
            throw new Error('OTP mail delivery timed out');
          },
        ),
      ]);
    } finally {
      deadline.abort();
    }
  }

  private getAppsScriptConfig(): AppsScriptConfig {
    const endpoint = URL.parse(
      this.config.get<string>('MAIL_APPS_SCRIPT_URL') ?? '',
    );
    if (
      !endpoint ||
      !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(
        endpoint.href,
      )
    ) {
      throw new Error(
        'MAIL_APPS_SCRIPT_URL must be a Google Apps Script /exec URL',
      );
    }

    const secret = this.config.get<string>('MAIL_APPS_SCRIPT_SECRET') ?? '';
    if (!/^[0-9a-f]{64}$/.test(secret) || secret.length !== 64) {
      throw new Error(
        'MAIL_APPS_SCRIPT_SECRET must be a 32-byte lowercase hex secret',
      );
    }
    return { endpoint, secret };
  }

  private async sendViaAppsScript(
    { endpoint, secret }: AppsScriptConfig,
    message: OtpEmail,
  ): Promise<void> {
    const body = JSON.stringify({ ...message, secret });
    if (Buffer.byteLength(body) > maxRequestBytes) {
      throw new Error('OTP email request is too large');
    }

    const signal = AbortSignal.timeout(deliveryTimeoutMs);
    const requestOptions: RequestInit = { redirect: 'manual', signal };
    let response = await fetch(endpoint, {
      ...requestOptions,
      method: 'POST',
      headers: { 'Content-Type': jsonMimeType },
      body,
    });

    // ContentService exposes the POST result through a one-time GET URL.
    if (response.status === 302 || response.status === 303) {
      const redirect = URL.parse(response.headers.get('location') ?? '');
      await response.body?.cancel();
      if (
        !redirect ||
        redirect.origin !== 'https://script.googleusercontent.com' ||
        redirect.username ||
        redirect.password ||
        redirect.pathname !== '/macros/echo' ||
        redirect.hash
      ) {
        throw new Error('Unexpected Apps Script redirect');
      }
      response = await fetch(redirect, { ...requestOptions, method: 'GET' });
    }

    const contentType = response.headers.get('content-type')?.split(';', 1)[0];
    if (
      response.status !== 200 ||
      contentType?.trim().toLowerCase() !== jsonMimeType
    ) {
      await response.body?.cancel();
      throw new Error('Invalid Apps Script response');
    }

    const result: unknown = await response.json();
    if (
      typeof result !== 'object' ||
      result === null ||
      !('ok' in result) ||
      result.ok !== true
    ) {
      throw new Error('Apps Script did not confirm delivery');
    }
  }
}
