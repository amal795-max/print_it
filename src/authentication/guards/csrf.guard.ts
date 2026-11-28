import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (safeMethods.has(request.method)) return true;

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
}
