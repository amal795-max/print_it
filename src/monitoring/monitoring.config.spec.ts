import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import { isMetricsEnabled } from './monitoring.env.js';

const root = join(process.cwd(), 'monitoring');

describe('monitoring infrastructure configs', () => {
  it('requires explicit local opt-in and disables exposition in production and on Render', () => {
    expect(isMetricsEnabled({ NODE_ENV: 'development' })).toBe(false);
    expect(
      isMetricsEnabled({ NODE_ENV: 'development', METRICS_ENABLED: 'true' }),
    ).toBe(true);
    expect(isMetricsEnabled({ NODE_ENV: 'test', METRICS_ENABLED: '1' })).toBe(
      true,
    );
    expect(
      isMetricsEnabled({ NODE_ENV: 'production', METRICS_ENABLED: 'true' }),
    ).toBe(false);
    expect(
      isMetricsEnabled({
        NODE_ENV: 'development',
        METRICS_ENABLED: 'true',
        RENDER: 'true',
      }),
    ).toBe(false);
    expect(isMetricsEnabled({ METRICS_ENABLED: 'true' })).toBe(false);
  });

  it('parses Docker Compose, Prometheus, and Grafana dashboard JSON', async () => {
    const compose = parseYaml(
      await readFile(join(root, 'docker-compose.monitoring.yml'), 'utf8'),
    ) as {
      services: Record<
        string,
        { image: string; ports?: string[]; extra_hosts?: string[] }
      >;
    };
    expect(compose.services.prometheus.image).toBe('prom/prometheus:v2.55.1');
    expect(compose.services.grafana.image).toBe('grafana/grafana:11.3.1');
    expect(compose.services.prometheus.ports).toEqual(['127.0.0.1:9090:9090']);
    expect(compose.services.grafana.ports).toEqual(['127.0.0.1:3100:3000']);
    expect(compose.services.prometheus.extra_hosts).toContain(
      'host.docker.internal:host-gateway',
    );

    const prometheus = parseYaml(
      await readFile(join(root, 'prometheus/prometheus.yml'), 'utf8'),
    ) as {
      scrape_configs: Array<{
        metrics_path: string;
        authorization: { type: string; credentials_file: string };
        static_configs: Array<{ targets: string[] }>;
      }>;
    };
    expect(prometheus.scrape_configs[0]?.metrics_path).toBe('/metrics');
    expect(prometheus.scrape_configs[0]?.authorization).toEqual({
      type: 'Bearer',
      credentials_file: '/etc/prometheus/metrics-token',
    });
    expect(prometheus.scrape_configs[0]?.static_configs[0]?.targets).toEqual([
      'host.docker.internal:3003',
    ]);

    const dashboard = JSON.parse(
      await readFile(
        join(root, 'grafana/dashboards/print-it-overview.json'),
        'utf8',
      ),
    ) as { title: string; panels: unknown[] };
    expect(dashboard.title).toContain('Print It');
    expect(dashboard.panels.length).toBeGreaterThanOrEqual(6);

    const datasource = parseYaml(
      await readFile(
        join(root, 'grafana/provisioning/datasources/prometheus.yml'),
        'utf8',
      ),
    ) as { datasources: Array<{ uid: string; url: string }> };
    expect(datasource.datasources[0]?.uid).toBe('prometheus');
    expect(datasource.datasources[0]?.url).toBe('http://prometheus:9090');
  });
});
