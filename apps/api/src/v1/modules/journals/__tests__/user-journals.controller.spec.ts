import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from 'src/common/decorators/public.decorator';
import { PublicArtistGuard } from 'src/common/guards/public-artist.guard';
import { PUBLIC_READ_THROTTLE } from 'src/common/utils/constants';
import { UserJournalsController } from '../user-journals.controller';

describe('UserJournalsController (AC-5)', () => {
  const proto = UserJournalsController.prototype;

  it('AC-5: is @Controller("users") guarded by PublicArtistGuard and throttled with PUBLIC_READ_THROTTLE', () => {
    expect(Reflect.getMetadata(PATH_METADATA, UserJournalsController)).toBe('users');

    const guards = Reflect.getMetadata(GUARDS_METADATA, UserJournalsController) as unknown[];
    expect(guards).toContain(PublicArtistGuard);

    expect(Reflect.getMetadata('THROTTLER:LIMITshort', UserJournalsController)).toBe(
      PUBLIC_READ_THROTTLE.short.limit,
    );
    expect(Reflect.getMetadata('THROTTLER:TTLshort', UserJournalsController)).toBe(
      PUBLIC_READ_THROTTLE.short.ttl,
    );
  });

  it('AC-5: exposes @Public GET :username/journals and GET :username/journals/:slug', () => {
    expect(Reflect.getMetadata(PATH_METADATA, proto.findAllByUsername)).toBe(':username/journals');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.findAllByUsername)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.findAllByUsername)).toBe(true);

    expect(Reflect.getMetadata(PATH_METADATA, proto.findByUsernameAndSlug)).toBe(
      ':username/journals/:slug',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, proto.findByUsernameAndSlug)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.findByUsernameAndSlug)).toBe(true);
  });

  it('AC-5: delegates both endpoints to JournalsService', async () => {
    const service = {
      findAllByUsername: vi.fn().mockResolvedValue([]),
      findByUsernameAndSlug: vi.fn().mockResolvedValue({ id: 1, slug: 'my-post' }),
    };
    const controller = new UserJournalsController(service as never);

    await controller.findAllByUsername('artist7', { page: 1, per_page: 10 } as never);
    expect(service.findAllByUsername).toHaveBeenCalledWith('artist7', { page: 1, per_page: 10 });

    await controller.findByUsernameAndSlug('artist7', 'my-post');
    expect(service.findByUsernameAndSlug).toHaveBeenCalledWith('artist7', 'my-post', {
      withNeighbours: false,
    });
  });

  it('AC-2: forwards ?neighbours=true as { withNeighbours: true } and false/undefined as { withNeighbours: false }', async () => {
    const service = {
      findAllByUsername: vi.fn(),
      findByUsernameAndSlug: vi.fn().mockResolvedValue({ id: 1, slug: 'my-post', prev: null, next: null }),
    };
    const controller = new UserJournalsController(service as never);

    await controller.findByUsernameAndSlug('artist7', 'my-post', { neighbours: true });
    expect(service.findByUsernameAndSlug).toHaveBeenLastCalledWith('artist7', 'my-post', {
      withNeighbours: true,
    });

    await controller.findByUsernameAndSlug('artist7', 'my-post', { neighbours: false });
    expect(service.findByUsernameAndSlug).toHaveBeenLastCalledWith('artist7', 'my-post', {
      withNeighbours: false,
    });

    await controller.findByUsernameAndSlug('artist7', 'my-post', {});
    expect(service.findByUsernameAndSlug).toHaveBeenLastCalledWith('artist7', 'my-post', {
      withNeighbours: false,
    });
  });
});
