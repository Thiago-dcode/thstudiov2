import 'reflect-metadata';
import { ForbiddenException, RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Query } from '@repo/database/facades';
import { IS_PUBLIC_KEY } from 'src/common/decorators/public.decorator';
import { AdminGuard } from 'src/common/guards/admin.guard';
import { AdminUsersController } from '../admin-users.controller';

vi.mock('@repo/database/facades', () => ({
  Query: {
    raw: vi.fn(),
  },
}));

describe('AdminUsersController (AC-1, AC-8)', () => {
  const proto = AdminUsersController.prototype;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('AC-1: mounts POST /users protected by AdminGuard and NOT @Public (401 unauthenticated via AuthGuard, 403 non-admin via AdminGuard)', () => {
    expect(Reflect.getMetadata(PATH_METADATA, AdminUsersController)).toBe('users');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.create)).toBe(RequestMethod.POST);

    // Must not bypass global AuthGuard (401 when unauthenticated)
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, AdminUsersController)).toBeFalsy();
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.create)).toBeFalsy();

    // Must enforce AdminGuard on controller or handler (403 when non-admin)
    const controllerGuards = (Reflect.getMetadata(GUARDS_METADATA, AdminUsersController) ?? []) as unknown[];
    const handlerGuards = (Reflect.getMetadata(GUARDS_METADATA, proto.create) ?? []) as unknown[];
    expect([...controllerGuards, ...handlerGuards]).toContain(AdminGuard);
  });

  it('AC-1: AdminGuard rejects unauthenticated/non-admin callers with 403 Forbidden and allows active ADMIN callers', async () => {
    const requestService = { user: null as unknown };
    const guard = new AdminGuard(requestService as never);

    // Missing user
    await expect(guard.canActivate()).rejects.toBeInstanceOf(ForbiddenException);

    // Non-admin user
    requestService.user = { id: 10, role: { id: 2, name: 'USER' } };
    await expect(guard.canActivate()).rejects.toBeInstanceOf(ForbiddenException);
    expect(Query.raw).not.toHaveBeenCalled();

    // Demoted or banned admin (DB returns no active ADMIN row)
    requestService.user = { id: 1, role: { id: 1, name: 'ADMIN' } };
    vi.mocked(Query.raw).mockResolvedValueOnce({ rows: [] } as never);
    await expect(guard.canActivate()).rejects.toBeInstanceOf(ForbiddenException);

    // Active admin in DB
    vi.mocked(Query.raw).mockResolvedValueOnce({ rows: [{ name: 'ADMIN' }] } as never);
    await expect(guard.canActivate()).resolves.toBe(true);
  });

  it('AC-8: enforces explicit @Throttle limits (short: 2/1s, medium: 10/60s, long: 30/600s) matching forceDelete', () => {
    expect(Reflect.getMetadata('THROTTLER:LIMITshort', proto.create)).toBe(2);
    expect(Reflect.getMetadata('THROTTLER:TTLshort', proto.create)).toBe(1000);
    expect(Reflect.getMetadata('THROTTLER:LIMITmedium', proto.create)).toBe(10);
    expect(Reflect.getMetadata('THROTTLER:TTLmedium', proto.create)).toBe(60000);
    expect(Reflect.getMetadata('THROTTLER:LIMITlong', proto.create)).toBe(30);
    expect(Reflect.getMetadata('THROTTLER:TTLlong', proto.create)).toBe(600000);

    // Matches AdminUsersController.forceDelete
    for (const key of [
      'THROTTLER:LIMITshort',
      'THROTTLER:TTLshort',
      'THROTTLER:LIMITmedium',
      'THROTTLER:TTLmedium',
      'THROTTLER:LIMITlong',
      'THROTTLER:TTLlong',
    ]) {
      expect(Reflect.getMetadata(key, proto.create)).toBe(
        Reflect.getMetadata(key, proto.forceDelete),
      );
    }
  });

  it('AC-1/AC-8: delegates create() thinly to AdminUsersService.create without extra logic', async () => {
    const expected = {
      id: 42,
      public_id: '00000000-0000-4000-8000-000000000042',
      email: 'newartist@example.com',
      username: 'newartist',
      role: { id: 2, name: 'ARTIST' },
    };
    const userService = { adminForceDeleteAccount: vi.fn() };
    const adminUsersService = { create: vi.fn().mockResolvedValue(expected) };
    const controller = new AdminUsersController(userService as never, adminUsersService as never);

    const body = {
      email: 'newartist@example.com',
      password: 'Password1',
      role_id: 2,
      username: 'newartist',
    } as never;

    const result = await controller.create(body);

    expect(result).toBe(expected);
    expect(adminUsersService.create).toHaveBeenCalledTimes(1);
    expect(adminUsersService.create).toHaveBeenCalledWith(body);
    expect(userService.adminForceDeleteAccount).not.toHaveBeenCalled();
  });
});
