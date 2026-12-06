import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { SessionUser } from '../common/interfaces/session.interface.js';
import type { User } from '../users/user.entity.js';
import { UsersService } from '../users/users.service.js';

export function toSessionUser(user: User): SessionUser {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    phone: user.phone,
    role: user.role,
    isVerified: user.isVerified,
  };
}

@Injectable()
export class SessionIdentityService {
  constructor(private readonly users: UsersService) {}

  async resolve(request: Request): Promise<SessionUser | undefined> {
    const id = request.session?.user?.id;
    const version = request.session?.credentialVersion;
    if (!id || version === undefined) return undefined;

    const user = await this.users.findById(id);
    if (user?.credentialVersion !== version) return undefined;
    return toSessionUser(user);
  }
}
