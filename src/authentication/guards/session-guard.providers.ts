import { APP_GUARD } from '@nestjs/core';
import { RolesGuard } from '../roles/roles.guard.js';
import { AuthGuard } from './auth.guard.js';
import { CsrfGuard } from './csrf.guard.js';

// Keep CSRF ahead of session checks and resolve the current user before roles.
export const sessionGuardProviders = [
  { provide: APP_GUARD, useClass: CsrfGuard },
  { provide: APP_GUARD, useClass: AuthGuard },
  { provide: APP_GUARD, useClass: RolesGuard },
];
