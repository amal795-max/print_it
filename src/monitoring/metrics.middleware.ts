import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { MetricsService } from './metrics.service.js';
import { normalizeHttpRoute } from './normalize-route.js';

@Injectable()
export class MetricsMiddleware implements NestMiddleware {
  constructor(private readonly metrics: MetricsService) {}

  use(request: Request, response: Response, next: NextFunction): void {
    // Skip self-scrapes to keep cardinality and noise low.
    if (request.path === '/metrics' || request.originalUrl?.startsWith('/metrics')) {
      next();
      return;
    }

    const started = process.hrtime.bigint();
    response.on('finish', () => {
      const elapsedNs = process.hrtime.bigint() - started;
      const durationSeconds = Number(elapsedNs) / 1e9;
      this.metrics.observeHttpRequest({
        method: request.method,
        route: normalizeHttpRoute(request),
        statusCode: response.statusCode,
        durationSeconds,
      });
    });
    next();
  }
}
