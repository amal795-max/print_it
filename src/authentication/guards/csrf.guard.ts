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
    const hasSession = Boolean(request.session?.id);
    const hasSessionToken = Boolean(expected);
    const hasHeader = Boolean(token);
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
        details: {
          hasSession,
          hasSessionToken,
          hasCsrfHeader: hasHeader,
          hint: !hasSession
            ? 'Call GET /auth/csrf-token with credentials first so the sid cookie is set'
            : !hasHeader
              ? 'Send X-CSRF-Token header from GET /auth/csrf-token'
              : !hasSessionToken
                ? 'Session has no csrfToken; fetch GET /auth/csrf-token again'
                : 'Header token does not match the session token; refetch after login/session change',
        },
      });
    }
    return true;
  }

  private isCsrfDisabledForLocalDev(): boolean {
    const disabled =
      process.env.CSRF_DISABLED === 'true' || process.env.CSRF_DISABLED === '1';
    if (!disabled) return false;
    const env = process.env.NODE_ENV;
    if (env !== 'development' && env !== 'test') return false;

    if (!CsrfGuard.warned) {
      CsrfGuard.warned = true;
      this.logger.warn(
        'CSRF protection is disabled (CSRF_DISABLED). Do not use this outside local testing.',
      );
    }
    return true;
  }
}
