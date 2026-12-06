import { Registry } from 'prom-client';
import { afterEach, describe, expect, it } from 'vitest';
import { MetricsService } from './metrics.service.js';

describe('MetricsService', () => {
  const services: MetricsService[] = [];

  afterEach(() => {
    for (const service of services.splice(0)) {
      service.onModuleDestroy();
    }
  });

  it('uses a dedicated registry so parallel instances do not collide', async () => {
    const first = new MetricsService(undefined, new Registry());
    const second = new MetricsService(undefined, new Registry());
    services.push(first, second);

    first.observeHttpRequest({
      method: 'GET',
      route: '/api/v1/probe/ok',
      statusCode: 200,
      durationSeconds: 0.01,
    });
    second.observeHttpRequest({
      method: 'GET',
      route: '/api/v1/probe/ok',
      statusCode: 500,
      durationSeconds: 0.02,
    });

    const firstText = await first.renderMetrics();
    const secondText = await second.renderMetrics();
    expect(firstText).toContain(
      'print_it_http_requests_total{method="GET",route="/api/v1/probe/ok",status_code="200"} 1',
    );
    expect(firstText).not.toContain('status_code="500"');
    expect(secondText).toContain('status_code="500"');
    expect(secondText).not.toContain('status_code="200"');
  });

  it('exposes default process metrics with the print_it_ prefix', async () => {
    const service = new MetricsService(undefined, new Registry());
    services.push(service);
    const text = await service.renderMetrics();
    expect(text).toContain('print_it_process_cpu_user_seconds_total');
    expect(text).toContain('print_it_process_resident_memory_bytes');
    expect(text).toContain('print_it_nodejs_eventloop_lag_seconds');
    expect(text).toContain('print_it_process_start_time_seconds');
  });
});
