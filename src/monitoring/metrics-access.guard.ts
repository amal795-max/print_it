import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { metricsAccessToken } from './monitoring.env.js';

function isLoopbackAddress(value: string | undefined): boolean {
  if (!value) return false;
  const host = value.replace(/^::ffff:/, '');
  return (
    host === '127.0.0.1' ||
    host === '::1' ||
    host === 'localhost' ||
    host === '::ffff:127.0.0.1'
  );
}

function tokensEqual(expected: string, provided: string): boolean {
  const left = Buffer.from(expected);
  const right = Buffer.from(provided);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Protects GET /metrics: bearer token when METRICS_TOKEN is set, otherwise
 * loopback-only. Not intended for public Render exposure.
 */
@Injectable()
export class MetricsAccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const expected = metricsAccessToken();
    const header = request.get('authorization') ?? '';
    const bearer = header.toLowerCase().startsWith('bearer ')
      ? header.slice(7).trim()
      : '';

    if (expected) {
      if (bearer && tokensEqual(expected, bearer)) return true;
      throw new UnauthorizedException({
        code: 'METRICS_UNAUTHORIZED',
        message: 'Metrics endpoint requires a valid bearer token',
        details: {},
      });
    }

    // Do not trust X-Forwarded-For here; loopback checks use the socket peer only.
    const remote = request.socket.remoteAddress ?? request.ip;
    if (isLoopbackAddress(remote)) return true;

    throw new UnauthorizedException({
      code: 'METRICS_UNAUTHORIZED',
      message: 'Metrics endpoint is restricted to loopback without METRICS_TOKEN',
      details: {},
    });
  }
}
