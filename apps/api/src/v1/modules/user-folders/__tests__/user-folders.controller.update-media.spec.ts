import 'reflect-metadata';
import { HttpStatus, RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { IsUserAuthPipe } from 'src/pipes/is-user-auth.pipe';
import { UserFoldersController } from '../user-folders.controller';

describe('UserFoldersController.updateMedia (route contract)', () => {
  const proto = UserFoldersController.prototype;

  it('AC-1: PATCH :id/folders/:public_id/media/batch answers 202 Accepted', () => {
    expect(Reflect.getMetadata(PATH_METADATA, proto.updateMedia)).toBe(':id/folders/:public_id/media/batch');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.updateMedia)).toBe(RequestMethod.PATCH);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.updateMedia)).toBe(HttpStatus.ACCEPTED);
  });

  it('AC-5: the :id param goes through IsUserAuthPipe', () => {
    const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, UserFoldersController, 'updateMedia') as Record<
      string,
      { data?: string; pipes?: unknown[] }
    >;
    const idArg = Object.values(args).find((arg) => arg.data === 'id');
    expect(idArg?.pipes).toContain(IsUserAuthPipe);
  });

  it('AC-1: returns the service result unchanged ({ queued: true })', async () => {
    const service = { updateMedia: vi.fn().mockResolvedValue({ queued: true }) };
    const controller = Object.create(proto) as UserFoldersController;
    Object.assign(controller, { userFoldersService: service });

    await expect(controller.updateMedia(7, 'pid', { include_children: false, update: { is_active: true } } as never)).resolves.toEqual({
      queued: true,
    });
    expect(service.updateMedia).toHaveBeenCalledWith(7, 'pid', { include_children: false, update: { is_active: true } });
  });
});
