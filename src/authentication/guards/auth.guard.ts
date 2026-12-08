import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { SessionUser } from '../../common/interfaces/session.interface.js';
import { PUBLIC_KEY } from '../public.decorator.js';
import { ROLES_KEY } from '../roles/roles.decorator.js';
import { SessionIdentityService } from '../session-identity.service.js';

interface AuthenticatedRequest extends Request {
  user?: SessionUser;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly identities: SessionIdentityService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) {
      // Reject conflicts, including roles inherited from the controller.
      return this.reflector.getAllAndOverride(ROLES_KEY, targets) === undefined;
    }

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const sessionUser = await this.identities.resolve(request);

    if (!sessionUser?.id) {
      throw new UnauthorizedException('Authentication required');
    }

    if (!sessionUser.isVerified) {
      throw new ForbiddenException('Email is not verified');
    }

    request.user = sessionUser;
    return true;
  }
}
