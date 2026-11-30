import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { HTTP_CODE_METADATA, METHOD_METADATA, PATH_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { ALLOW_WHILE_STRIKE_BANNED_KEY } from 'src/common/decorators/allow-while-strike-banned.decorator';
import { IS_PUBLIC_KEY } from 'src/common/decorators/public.decorator';
import { UserMilestonesController } from './user-milestones.controller';

describe('UserMilestonesController (AC-12, AC-13)', () => {
  const proto = UserMilestonesController.prototype;

  const build = (userId: number) => {
    const service = { claim: jest.fn().mockResolvedValue({ milestones: [] }) };
    const requestService = { user: { id: userId } };
    const controller = new UserMilestonesController(service as never, requestService as never);
    return { controller, service };
  };

  it('AC-12: is POST analytics/milestones/claim with status 200', () => {
    expect(Reflect.getMetadata(PATH_METADATA, UserMilestonesController)).toBe('analytics/milestones');
    expect(Reflect.getMetadata(PATH_METADATA, proto.claim)).toBe('claim');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.claim)).toBe(RequestMethod.POST);
    expect(Reflect.getMetadata(HTTP_CODE_METADATA, proto.claim)).toBe(200);
  });

  it('AC-13: is not public (the global AuthGuard returns 401 without a token)', () => {
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.claim)).toBeUndefined();
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, UserMilestonesController)).toBeUndefined();
  });

  it('AC-13: is allowed while strike-banned', () => {
    expect(Reflect.getMetadata(ALLOW_WHILE_STRIKE_BANNED_KEY, proto.claim)).toBe(true);
  });

  it('AC-13: takes no route param, query or body (no user id to address another user)', () => {
    expect(Reflect.getMetadata(ROUTE_ARGS_METADATA, UserMilestonesController, 'claim')).toBeUndefined();
    expect(proto.claim.length).toBe(0);
  });

  it('AC-13: claims only the session user, whoever that is (an admin gets their own rows)', async () => {
    const { controller, service } = build(99);
    await controller.claim();
    expect(service.claim).toHaveBeenCalledTimes(1);
    expect(service.claim).toHaveBeenCalledWith(99);
  });

  it('AC-12: returns the service response unchanged', async () => {
    const { controller, service } = build(7);
    const payload = { milestones: [{ name: 'sign_up', params: { method: 'email' }, achieved_at: '2026-11-28T10:00:00.000Z' }] };
    service.claim.mockResolvedValue(payload);
    await expect(controller.claim()).resolves.toBe(payload);
  });
});
