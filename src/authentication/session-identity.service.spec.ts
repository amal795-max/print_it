import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { UsersService } from '../users/users.service.js';
import { UserRole } from './roles/user-role.enum.js';
import { SessionIdentityService } from './session-identity.service.js';

describe('SessionIdentityService', () => {
  const profile = {
    id: '11111111-1111-4111-8111-111111111111',
    fullName: 'Persisted customer',
    email: 'customer@example.test',
    phone: '0912345678',
    role: UserRole.CUSTOMER,
    isVerified: true,
  };

  function setup(version?: number) {
    const findById = vi
      .fn()
      .mockResolvedValue({ ...profile, credentialVersion: 2 });
    const service = new SessionIdentityService({
      findById,
    } as unknown as UsersService);
    const request = {
      session: {
        credentialVersion: version,
        user: { ...profile, role: UserRole.ADMIN },
      },
    } as unknown as Request;
    return { service, request, findById };
  }

  it('requires legacy sessions to sign in again', async () => {
    const { service, request, findById } = setup();
    await expect(service.resolve(request)).resolves.toBeUndefined();
    expect(findById).not.toHaveBeenCalled();
  });

  it('rejects a superseded credential version and deleted accounts', async () => {
    const stale = setup(1);
    await expect(stale.service.resolve(stale.request)).resolves.toBeUndefined();
    const missing = setup(2);
    missing.findById.mockResolvedValue(null);
    await expect(
      missing.service.resolve(missing.request),
    ).resolves.toBeUndefined();
  });

  it('returns the current public identity from PostgreSQL', async () => {
    const { service, request } = setup(2);
    await expect(service.resolve(request)).resolves.toEqual(profile);
  });
});
