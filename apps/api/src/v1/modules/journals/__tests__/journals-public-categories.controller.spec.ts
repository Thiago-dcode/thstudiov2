import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { IS_PUBLIC_KEY } from 'src/common/decorators/public.decorator';
import { PUBLIC_READ_THROTTLE } from 'src/common/utils/constants';
import { JournalsController } from '../journals.controller';
import { UserJournalsController } from '../user-journals.controller';
import { IndexJournalRequest, IndexPublicJournalRequest } from '../requests/index-journal.request';

vi.mock('@repo/database/facades', () => ({
  Query: { table: vi.fn(), raw: vi.fn() },
}));

const check = async (plain: Record<string, unknown>) => {
  const dto = plainToInstance(IndexPublicJournalRequest, plain);
  const errors = await validate(dto, { whitelist: true });
  return { dto, errors };
};

describe('JournalsController public categories (journals-index-categories)', () => {
  const proto = JournalsController.prototype;

  it('AC-1: GET /journals/categories is @Public and throttled with PUBLIC_READ_THROTTLE', () => {
    expect(Reflect.getMetadata(PATH_METADATA, proto.findPublicCategories)).toBe('categories');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.findPublicCategories)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.findPublicCategories)).toBe(true);
    expect(Reflect.getMetadata('THROTTLER:LIMITshort', proto.findPublicCategories)).toBe(
      PUBLIC_READ_THROTTLE.short.limit,
    );
    expect(Reflect.getMetadata('THROTTLER:TTLshort', proto.findPublicCategories)).toBe(
      PUBLIC_READ_THROTTLE.short.ttl,
    );
  });

  it('AC-1: the controller delegates to the service and returns its result', async () => {
    const list = [{ id: 1, name: 'A', slug: 'a', journal_count: 1 }];
    const service = { findPublicCategories: vi.fn().mockResolvedValue(list) };
    const controller = new JournalsController(service as never);
    await expect(controller.findPublicCategories()).resolves.toBe(list);
  });

  it('AC-4: categories is declared before :slug (route order) and :slug still exists', () => {
    const names = Object.getOwnPropertyNames(proto);
    expect(names.indexOf('findPublicCategories')).toBeGreaterThan(-1);
    expect(names.indexOf('findPublicCategories')).toBeLessThan(names.indexOf('findBySlug'));
    expect(Reflect.getMetadata(PATH_METADATA, proto.findBySlug)).toBe(':slug');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.findBySlug)).toBe(RequestMethod.GET);
  });

  it('AC-5/AC-6: findAll binds IndexPublicJournalRequest as its query type', () => {
    const types = Reflect.getMetadata('design:paramtypes', proto, 'findAll') as unknown[];
    expect(types[0]).toBe(IndexPublicJournalRequest);
  });

  it('AC-6: q longer than 80 chars is rejected', async () => {
    const { errors } = await check({ q: 'a'.repeat(81) });
    expect(errors.some((e) => e.property === 'q')).toBe(true);
  });

  it('AC-6: q of exactly 80 chars is accepted; q is trimmed', async () => {
    const ok = await check({ q: 'a'.repeat(80) });
    expect(ok.errors).toHaveLength(0);

    const trimmed = await check({ q: '   hello  ' });
    expect(trimmed.errors).toHaveLength(0);
    expect(trimmed.dto.q).toBe('hello');
  });

  it('AC-6: whitespace-only q passes validation and becomes an empty string (ignored downstream)', async () => {
    const { dto, errors } = await check({ q: '     ' });
    expect(errors).toHaveLength(0);
    expect(dto.q).toBe('');
  });

  it('AC-6: q padded beyond 80 chars with spaces is trimmed first (not rejected)', async () => {
    const { errors } = await check({ q: `  ${'a'.repeat(79)}  ` });
    expect(errors).toHaveLength(0);
  });

  it('AC-5: category_slug accepts slug-shaped values and rejects others', async () => {
    for (const ok of ['process', 'behind-the-scenes', 'a1', 'news-2']) {
      expect((await check({ category_slug: ok })).errors).toHaveLength(0);
    }
    for (const bad of ['Process', 'has space', "x'; --", '-lead', 'trail-', 'a--b', '', 'a'.repeat(101)]) {
      const { errors } = await check({ category_slug: bad });
      expect(errors.some((e) => e.property === 'category_slug'), `slug "${bad}"`).toBe(true);
    }
  });

  it('AC-5: category_id and pagination keep working on the public request', async () => {
    const { dto, errors } = await check({ category_id: '5', page: '2', per_page: '12' });
    expect(errors).toHaveLength(0);
    expect(dto.category_id).toBe(5);
  });

  it('AC-7: Atelier list keeps IndexJournalRequest (no q / category_slug); the artist list uses IndexPublicJournalRequest', async () => {
    const mine = Reflect.getMetadata('design:paramtypes', proto, 'findAllForOwner') as unknown[];
    expect(mine[0]).toBe(IndexJournalRequest);

    const userProto = UserJournalsController.prototype;
    const artistList = Reflect.getMetadata(
      'design:paramtypes',
      userProto,
      'findAllByUsername',
    ) as unknown[];
    expect(artistList[1]).toBe(IndexPublicJournalRequest);

    // The DTO itself has no such properties, so the global whitelist pipe strips them.
    const dto = plainToInstance(IndexJournalRequest, { q: 'x', category_slug: 'news' });
    await validate(dto, { whitelist: true });
    expect((dto as Record<string, unknown>).q).toBeUndefined();
    expect((dto as Record<string, unknown>).category_slug).toBeUndefined();
  });
});
