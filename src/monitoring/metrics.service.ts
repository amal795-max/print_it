import {
  Injectable,
  OnModuleDestroy,
  Optional,
  Inject,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  Counter,
  Gauge,
  Histogram,
  Registry,
  collectDefaultMetrics,
} from 'prom-client';
import { QueueMetricsCollector } from './queue-metrics.collector.js';

export const METRICS_REGISTRY = Symbol('METRICS_REGISTRY');

@Injectable()
export class MetricsService implements OnModuleDestroy {
  readonly registry: Registry;
  private readonly httpRequestsTotal: Counter;
  private readonly httpRequestDurationSeconds: Histogram;
  private readonly queueCollector: QueueMetricsCollector | undefined;

  constructor(
    @Optional() config?: ConfigService,
    @Optional() @Inject(METRICS_REGISTRY) registry?: Registry,
  ) {
    this.registry = registry ?? new Registry();
    collectDefaultMetrics({
      register: this.registry,
      prefix: 'print_it_',
    });

    this.httpRequestsTotal = new Counter({
      name: 'print_it_http_requests_total',
      help: 'Total HTTP requests handled by the Nest application',
      labelNames: ['method', 'route', 'status_code'] as const,
      registers: [this.registry],
    });

    this.httpRequestDurationSeconds = new Histogram({
      name: 'print_it_http_request_duration_seconds',
      help: 'HTTP request duration in seconds',
      labelNames: ['method', 'route', 'status_code'] as const,
      // Buckets sized for API latency smoke checks (supports p50/p95/p99).
      buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
      registers: [this.registry],
    });

    const waiting = new Gauge({
      name: 'print_it_bullmq_jobs_waiting',
      help: 'Waiting jobs on the order notification queue when enabled',
      registers: [this.registry],
    });
    const active = new Gauge({
      name: 'print_it_bullmq_jobs_active',
      help: 'Active jobs on the order notification queue when enabled',
      registers: [this.registry],
    });
    const completed = new Gauge({
      name: 'print_it_bullmq_jobs_completed',
      help: 'Completed jobs retained on the order notification queue when enabled',
      registers: [this.registry],
    });
    const failed = new Gauge({
      name: 'print_it_bullmq_jobs_failed',
      help: 'Failed jobs retained on the order notification queue when enabled',
      registers: [this.registry],
    });
    const delayed = new Gauge({
      name: 'print_it_bullmq_jobs_delayed',
      help: 'Delayed jobs on the order notification queue when enabled',
      registers: [this.registry],
    });

    if (config) {
      this.queueCollector = new QueueMetricsCollector(
        config,
        waiting,
        active,
        completed,
        failed,
        delayed,
      );
    }
  }

  observeHttpRequest(input: {
    method: string;
    route: string;
    statusCode: number;
    durationSeconds: number;
  }): void {
    const method = input.method.toUpperCase();
    const route = input.route || 'unknown';
    const status_code = String(input.statusCode);
    const labels = { method, route, status_code };
    this.httpRequestsTotal.inc(labels);
    this.httpRequestDurationSeconds.observe(labels, input.durationSeconds);
  }

  async renderMetrics(): Promise<string> {
    if (this.queueCollector) {
      await this.queueCollector.refresh();
    }
    return this.registry.metrics();
  }

  contentType(): string {
    return this.registry.contentType;
  }

  onModuleDestroy(): void {
    this.registry.clear();
  }
}
