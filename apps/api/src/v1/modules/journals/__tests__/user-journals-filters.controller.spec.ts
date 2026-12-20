import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IS_PUBLIC_KEY } from 'src/common/decorators/public.decorator';
import { PublicArtistGuard } from 'src/common/guards/public-artist.guard';
import { PUBLIC_READ_THROTTLE } from 'src/common/utils/constants';
import { IndexPublicJournalRequest } from '../requests/index-journal.request';
import { UserJournalsController } from '../user-journals.controller';

vi.mock('@repo/database/facades', () => ({
  Query: { table: vi.fn(), raw: vi.fn() },
}));

const check = async (plain: Record<string, unknown>) => {
  const dto = plainToInstance(IndexPublicJournalRequest, plain);
  const errors = await validate(dto, { whitelist: true });
  return { dto, errors };
};

describe('UserJournalsController artist filters (artist-journals-filters)', () => {
  const proto = UserJournalsController.prototype;

  it('AC-5: GET :username/journal-categories is a GET, @Public and throttled with PUBLIC_READ_THROTTLE', () => {
    expect(Reflect.getMetadata(PATH_METADATA, proto.findCategoriesByUsername)).toBe(
      ':username/journal-categories',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, proto.findCategoriesByUsername)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.findCategoriesByUsername)).toBe(true);
    // The class-level @Throttle(PUBLIC_READ_THROTTLE) applies to every handler.
    expect(Reflect.getMetadata('THROTTLER:LIMITshort', UserJournalsController)).toBe(
      PUBLIC_READ_THROTTLE.short.limit,
    );
    expect(Reflect.getMetadata('THROTTLER:TTLshort', UserJournalsController)).toBe(
      PUBLIC_READ_THROTTLE.short.ttl,
    );
  });

  it('AC-5: PublicArtistGuard stays on the class, so it covers the categories route', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, UserJournalsController) as unknown[];
    expect(guards).toContain(PublicArtistGuard);
  });

  it('AC-5: the categories path never collides with the :slug entry route', () => {
    expect(Reflect.getMetadata(PATH_METADATA, proto.findByUsernameAndSlug)).toBe(
      ':username/journals/:slug',
    );
    expect(Reflect.getMetadata(PATH_METADATA, proto.findAllByUsername)).toBe(':username/journals');
    // No `journals/categories` route is registered on the user controller.
    const paths = Object.getOwnPropertyNames(proto)
      .filter((n) => n !== 'constructor')
      .map((n) => Reflect.getMetadata(PATH_METADATA, (proto as never)[n]));
    expect(paths).not.toContain(':username/journals/categories');
  });

  it('AC-5: delegates to the service with the username and returns its result', async () => {
    const list = [{ id: 1, name: 'A', slug: 'a', journal_count: 2 }];
    const service = { findCategoriesByUsername: vi.fn().mockResolvedValue(list) };
    const controller = new UserJournalsController(service as never);
    await expect(controller.findCategoriesByUsername('ana')).resolves.toBe(list);
    expect(service.findCategoriesByUsername).toHaveBeenCalledWith('ana');
  });

  it('AC-1: the artist list binds IndexPublicJournalRequest and passes query through', async () => {
    const types = Reflect.getMetadata('design:paramtypes', proto, 'findAllByUsername') as unknown[];
    expect(types[1]).toBe(IndexPublicJournalRequest);

    const rows = [{ id: 1 }];
    const service = { findAllByUsername: vi.fn().mockResolvedValue(rows) };
    const controller = new UserJournalsController(service as never);
    const query = { category_slug: 'news', q: 'x' } as IndexPublicJournalRequest;
    await expect(controller.findAllByUsername('ana', query)).resolves.toBe(rows);
    expect(service.findAllByUsername).toHaveBeenCalledWith('ana', query);
  });

  it('AC-3: valid category_slug passes; non slug-shaped or over 100 chars fails', async () => {
    for (const ok of ['process', 'behind-the-scenes', 'a1']) {
      expect((await check({ category_slug: ok })).errors).toHaveLength(0);
    }
    for (const bad of ['Process', 'has space', "x'; --", '-lead', 'a--b', 'a'.repeat(101)]) {
      const { errors } = await check({ category_slug: bad });
      expect(errors.some((e) => e.property === 'category_slug'), `slug "${bad}"`).toBe(true);
    }
  });

  it('AC-3: q with a NUL character or over 80 chars fails', async () => {
    expect((await check({ q: 'ab\u0000c' })).errors.some((e) => e.property === 'q')).toBe(true);
    expect((await check({ q: 'a'.repeat(81) })).errors.some((e) => e.property === 'q')).toBe(true);
    expect((await check({ q: 'a'.repeat(80) })).errors).toHaveLength(0);
  });

  it('AC-3: q is trimmed and a blank q becomes an empty string (no filter downstream)', async () => {
    expect((await check({ q: '  hello  ' })).dto.q).toBe('hello');
    const blank = await check({ q: '    ' });
    expect(blank.errors).toHaveLength(0);
    expect(blank.dto.q).toBe('');
  });
});
