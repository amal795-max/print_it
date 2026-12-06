import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import type { SessionUser } from '../../common/interfaces/session.interface.js';
import { SessionIdentityService } from '../session-identity.service.js';

interface AuthenticatedRequest extends Request {
  user?: SessionUser;
}

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly identities: SessionIdentityService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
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
