import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { MetricsService } from './metrics.service.js';
import { normalizeHttpRoute } from './normalize-route.js';

@Injectable()
export class MetricsMiddleware implements NestMiddleware {
  constructor(private readonly metrics: MetricsService) {}

  use(request: Request, response: Response, next: NextFunction): void {
    const started = process.hrtime.bigint();
    response.on('finish', () => {
      const route = normalizeHttpRoute(request);
      if (route === '/metrics') return;

      const elapsedNs = process.hrtime.bigint() - started;
      const durationSeconds = Number(elapsedNs) / 1e9;
      this.metrics.observeHttpRequest({
        method: request.method,
        route,
        statusCode: response.statusCode,
        durationSeconds,
      });
    });
    next();
  }
}
