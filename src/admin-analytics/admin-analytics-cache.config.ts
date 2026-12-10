import { ConfigService } from '@nestjs/config';

export function readAdminAnalyticsCacheConfig(config: ConfigService) {
  const enabled = config.get<string>('ANALYTICS_CACHE_ENABLED', 'false');
  if (enabled !== 'true' && enabled !== 'false') {
    throw new Error('ANALYTICS_CACHE_ENABLED must be true or false');
  }

  const ttl = config.get<string>('ANALYTICS_CACHE_TTL_SECONDS', '15');
  if (!/^\d{1,2}$/.test(ttl) || Number(ttl) < 1 || Number(ttl) > 60) {
    throw new Error(
      'ANALYTICS_CACHE_TTL_SECONDS must be an integer from 1 to 60',
    );
  }

  return { enabled: enabled === 'true', ttlSeconds: Number(ttl) };
}
