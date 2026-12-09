import type { ConfigService } from '@nestjs/config';

export function isLocalAddress(host: string | undefined): host is string {
  return host === '127.0.0.1' || host === '::1';
}

export function orderNotificationConfig(config: ConfigService) {
  const environment = config.get<string>('NODE_ENV');
  if (
    config.get<string>('ORDER_NOTIFICATIONS_ENABLED') !== 'true' ||
    (environment !== 'development' && environment !== 'test') ||
    config.get<string>('RENDER') ||
    !isLocalAddress(config.get<string>('DB_HOST'))
  ) {
    return { enabled: false } as const;
  }

  const host = config.get<string>('ORDER_NOTIFICATIONS_REDIS_HOST');
  const portText = config.get<string>('ORDER_NOTIFICATIONS_REDIS_PORT') ?? '';
  const port = Number(portText);
  if (
    !isLocalAddress(host) ||
    !/^\d+$/.test(portText) ||
    port < 1 ||
    port > 65535
  ) {
    return { enabled: false, invalidRedis: true } as const;
  }

  return {
    enabled: true,
    connection: { host, port },
    sendEmail:
      environment === 'development' &&
      config.get<string>('ORDER_NOTIFICATIONS_SMTP_SEND') === 'true',
  } as const;
}
