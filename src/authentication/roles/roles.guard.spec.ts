import 'reflect-metadata';
import { Reflector } from '@nestjs/core';
import { ExecutionContextHost } from '@nestjs/core/internal';
import { Roles } from './roles.decorator.js';
import { RolesGuard } from './roles.guard.js';
import { UserRole } from './user-role.enum.js';

class PublicController {
  read() {}
}

@Roles(UserRole.CUSTOMER)
class RestrictedController {
  read() {}

  @Roles(UserRole.ADMIN)
  review() {}

  @Roles(UserRole.CUSTOMER, UserRole.ADMIN)
  attachment() {}
}

describe('RolesGuard', () => {
  const guard = new RolesGuard(new Reflector());

  function context(
    controller: typeof PublicController | typeof RestrictedController,
    handler: () => void,
    role?: UserRole,
  ) {
    const request = role === undefined ? {} : { user: { role } };
    return new ExecutionContextHost([request], controller, handler);
  }

  it('allows a request on a route with no role metadata', () => {
    expect(
      guard.canActivate(
        context(PublicController, PublicController.prototype.read),
      ),
    ).toBe(true);
  });

  it.each([
    [UserRole.CUSTOMER, true],
    [UserRole.ADMIN, false],
    [undefined, false],
  ])('enforces the controller role for %s', (role, allowed) => {
    expect(
      guard.canActivate(
        context(
          RestrictedController,
          RestrictedController.prototype.read,
          role,
        ),
      ),
    ).toBe(allowed);
  });

  it.each([
    [UserRole.ADMIN, true],
    [UserRole.CUSTOMER, false],
    [undefined, false],
  ])(
    'uses the handler role instead of the controller role for %s',
    (role, allowed) => {
      expect(
        guard.canActivate(
          context(
            RestrictedController,
            RestrictedController.prototype.review,
            role,
          ),
        ),
      ).toBe(allowed);
    },
  );

  it.each([UserRole.CUSTOMER, UserRole.ADMIN])(
    'allows %s when the handler permits both roles',
    (role) => {
      expect(
        guard.canActivate(
          context(
            RestrictedController,
            RestrictedController.prototype.attachment,
            role,
          ),
        ),
      ).toBe(true);
    },
  );
});
