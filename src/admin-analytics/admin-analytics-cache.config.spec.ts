import { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAdminAnalyticsCacheConfig } from './admin-analytics-cache.config.js';

function config(values: Record<string, string> = {}) {
  return new ConfigService(values);
}

describe('admin analytics cache configuration', () => {
  beforeEach(() => {
    vi.stubEnv('ANALYTICS_CACHE_ENABLED', undefined);
    vi.stubEnv('ANALYTICS_CACHE_TTL_SECONDS', undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it('defaults to disabled with a 15-second TTL', () => {
    expect(readAdminAnalyticsCacheConfig(config())).toEqual({
      enabled: false,
      ttlSeconds: 15,
    });
  });

  it.each(['1', '60'])('accepts a TTL of %s seconds', (ttl) => {
    expect(
      readAdminAnalyticsCacheConfig(
        config({
          ANALYTICS_CACHE_ENABLED: 'true',
          ANALYTICS_CACHE_TTL_SECONDS: ttl,
        }),
      ),
    ).toEqual({ enabled: true, ttlSeconds: Number(ttl) });
  });

  it.each(['', '0', '-1', '61', '1.5', '1e1', ' 15', '15\n', 'NaN'])(
    'rejects malformed or out-of-range TTL %j',
    (ttl) => {
      expect(() =>
        readAdminAnalyticsCacheConfig(
          config({
            ANALYTICS_CACHE_TTL_SECONDS: ttl,
          }),
        ),
      ).toThrow('ANALYTICS_CACHE_TTL_SECONDS');
    },
  );

  it('rejects an invalid enable flag', () => {
    expect(() =>
      readAdminAnalyticsCacheConfig(
        config({
          ANALYTICS_CACHE_ENABLED: 'yes',
        }),
      ),
    ).toThrow('ANALYTICS_CACHE_ENABLED');
  });
});
