import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Logger,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export class CsrfGuard implements CanActivate {
  private static warned = false;
  private readonly logger = new Logger(CsrfGuard.name);

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (safeMethods.has(request.method)) return true;

    if (this.isCsrfDisabledForLocalDev()) {
      return true;
    }

    const expected = request.session?.csrfToken;
    const token = request.get('X-CSRF-Token');
    if (
      !expected ||
      !token ||
      token.length !== expected.length ||
      !tokenPattern.test(expected) ||
      !tokenPattern.test(token) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(token))
    ) {
      throw new ForbiddenException({
        code: 'CSRF_TOKEN_INVALID',
        message: 'Missing or invalid CSRF token',
      });
    }
    return true;
  }

  /** Local/dev only bypass. Never allowed when NODE_ENV=production. */
  private isCsrfDisabledForLocalDev(): boolean {
    const disabled =
      process.env.CSRF_DISABLED === 'true' || process.env.CSRF_DISABLED === '1';
    if (!disabled) return false;
    if (process.env.NODE_ENV === 'production') return false;

    if (!CsrfGuard.warned) {
      CsrfGuard.warned = true;
      this.logger.warn(
        'CSRF protection is disabled (CSRF_DISABLED). Do not use this outside local testing.',
      );
    }
    return true;
  }
}
