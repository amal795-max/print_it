/** True when local/process metrics exposition is explicitly enabled. */
export function isMetricsEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') &&
    !env.RENDER &&
    (env.METRICS_ENABLED === 'true' || env.METRICS_ENABLED === '1')
  );
}

/** Optional bearer token for GET /metrics. Empty means loopback-only access. */
export function metricsAccessToken(
  env: NodeJS.ProcessEnv = process.env,
): string {
  return (env.METRICS_TOKEN ?? '').trim();
}
