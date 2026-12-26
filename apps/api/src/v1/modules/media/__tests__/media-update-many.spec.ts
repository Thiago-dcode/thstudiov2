import { BadRequestException, NotFoundException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT } from '@repo/common-lib/constants/events';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Query } from '@repo/database/facades';
import { RequestService } from 'src/common/services/request.service';
import { consoleLogger } from 'src/common/testing/console-logger';
import { MediaRepository } from '../media.repository';
import { MediaService } from '../media.service';
import type { UpdateManyMediaRequest } from '../requests/update-many-media.request';

const USER_ID = 7;
const TITLE = 'SECRETTITLE Dusk over the bay';
const PLACE = {
  place_id: 'SECRETPLACEID-123',
  formatted: 'SECRETFORMATTED, Lisbon, Portugal',
  name: 'SECRETNAME',
  result_type: 'city',
  latitude: 38.71667,
  longitude: -9.13333,
  country: 'Portugal',
  country_code: 'pt',
};

type Row = { id: number; user_id: number; public_id: string; blocked_at: Date | null };

const row = (id: number, over: Partial<Row> = {}): Row => ({
  id,
  user_id: USER_ID,
  public_id: `pub-${id}`,
  blocked_at: null,
  ...over,
});

const saved = (id: number) => ({
  id,
  user_id: USER_ID,
  public_id: `pub-${id}`,
  thumbnail: `t/${id}.webp`,
  url: `u/${id}.mp4`,
  previews: [`t/${id}.webp`, `f/${id}-2.webp`],
  video_preview: `p/${id}.mp4`,
  categories: [{ id: 100 + id, name: `cat-${id}` }],
});

const repository = {
  findManyByIds: vi.fn(),
  findManyByIdsWithCategories: vi.fn(),
  selectableCategoryIds: vi.fn(),
  updateFieldsByIds: vi.fn(),
  attach: vi.fn(),
};
const locations = { resolve: vi.fn() };
const helpers = { getAsset: vi.fn(), deleteCached: vi.fn() };
const events = { emit: vi.fn() };
const requestService = {
  user: { id: USER_ID },
  log: (channel: string, { operation }: { operation?: string } = {}) =>
    consoleLogger({
      defaultOptions: (operation ? { channel, operation } : { channel }) as never,
    }),
};

const build = () =>
  new MediaService(
    repository as never,
    {} as never,
    requestService as unknown as RequestService,
    {} as never,
    helpers as never,
    events as never,
    locations as never,
    {} as never,
  );

const run = (media: number[], update: Record<string, unknown>) =>
  build().updateMany({ media, update } as unknown as UpdateManyMediaRequest);

let output: { method: string; text: string }[] = [];

beforeEach(() => {
  vi.resetAllMocks();
  output = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      output.push({ method, text: args.map(String).join(' ') });
    });
  }
  repository.findManyByIds.mockImplementation(async (ids: number[]) => ids.map((id) => row(id)));
  // Deliberately reversed: the response must follow the request, not the database.
  repository.findManyByIdsWithCategories.mockImplementation(async (ids: number[]) => [...ids].reverse().map(saved));
  repository.selectableCategoryIds.mockImplementation(async (ids: number[]) => ids);
  repository.updateFieldsByIds.mockResolvedValue(undefined);
  repository.attach.mockResolvedValue(undefined);
  locations.resolve.mockResolvedValue({ id: 55 });
  helpers.getAsset.mockImplementation(async (path: string) => `signed:${path}`);
  helpers.deleteCached.mockResolvedValue(undefined);
});

afterEach(() => vi.restoreAllMocks());

const expectNoWrite = () => {
  expect(repository.updateFieldsByIds).not.toHaveBeenCalled();
  expect(repository.attach).not.toHaveBeenCalled();
  expect(events.emit).not.toHaveBeenCalled();
};

const attachedFor = () =>
  repository.attach.mock.calls.map(([table, options]) => {
    expect(table).toBe('media_categories');
    expect(options).toMatchObject({ modelCol: 'media_id', attachCol: 'category_id', removePrevious: true });
    return [options.modelValue, options.valuesToAttach];
  });

const lines = (message: string) => output.filter((line) => line.text.includes(message));
const parsed = (text: string) => JSON.parse(text) as Record<string, unknown>;
/** Looks a key up at any depth, so the assertions do not depend on the entry's exact nesting. */
const find = (value: unknown, key: string): unknown => {
  if (!value || typeof value !== 'object') return undefined;
  const record = value as Record<string, unknown>;
  if (key in record) return record[key];
  for (const child of Object.values(record)) {
    const hit = find(child, key);
    if (hit !== undefined) return hit;
  }
  return undefined;
};

describe('MediaService.updateMany: title', () => {
  it('AC-1: sets the trimmed title on every listed row in one write and touches nothing else', async () => {
    await run([1, 2], { title: '  Dusk  ' });

    expect(repository.updateFieldsByIds).toHaveBeenCalledTimes(1);
    expect(repository.updateFieldsByIds.mock.calls[0]).toEqual([[1, 2], USER_ID, { title: 'Dusk' }]);
    expect(Object.keys(repository.updateFieldsByIds.mock.calls[0][2])).toEqual(['title']);
    expect(repository.attach).not.toHaveBeenCalled();
    expect(locations.resolve).not.toHaveBeenCalled();
  });

  it('AC-1: returns rows in request order (deduped), with signed assets and categories on every row', async () => {
    const result = await run([3, 1, 3, 2], { title: 'Dusk' });

    expect(repository.updateFieldsByIds.mock.calls[0][0]).toEqual([3, 1, 2]);
    expect(result.map((media) => media.id)).toEqual([3, 1, 2]);
    for (const media of result) {
      expect(media.thumbnail).toBe(`signed:t/${media.id}.webp`);
      expect(media.url).toBe(`signed:u/${media.id}.mp4`);
      expect(media.previews).toEqual([`signed:t/${media.id}.webp`, `signed:f/${media.id}-2.webp`]);
      expect(media.video_preview).toBe(`signed:p/${media.id}.mp4`);
      expect(media.categories).toEqual([{ id: 100 + media.id, name: `cat-${media.id}` }]);
    }
  });

  it.each(['', '    ', ' \n\t '])('AC-2: title %j stores NULL on every listed row', async (title) => {
    await run([1, 2], { title });

    expect(repository.updateFieldsByIds.mock.calls[0]).toEqual([[1, 2], USER_ID, { title: null }]);
  });
});

describe('MediaService.updateMany: categories', () => {
  it('AC-3: replaces each media with the selectable subset and writes no row columns', async () => {
    repository.selectableCategoryIds.mockImplementation(async (ids: number[]) => ids.filter((id) => id !== 99));

    await run([1, 2], { category_ids: [10, 99, 11] });

    expect(attachedFor()).toEqual([
      [1, [10, 11]],
      [2, [10, 11]],
    ]);
    expect(repository.updateFieldsByIds).not.toHaveBeenCalled();
  });

  it('AC-3: [] clears the categories of every listed media', async () => {
    await run([1, 2], { category_ids: [] });

    expect(attachedFor()).toEqual([
      [1, []],
      [2, []],
    ]);
    expect(repository.updateFieldsByIds).not.toHaveBeenCalled();
  });

  it('AC-3: a list with no selectable id is a 400 and nothing is written, other fields included', async () => {
    repository.selectableCategoryIds.mockResolvedValue([]);

    await expect(run([1, 2], { category_ids: [99], title: 'x', is_active: true })).rejects.toBeInstanceOf(BadRequestException);
    expectNoWrite();
  });

  it('AC-3: media are replaced one at a time, never concurrently', async () => {
    let inFlight = 0;
    let peak = 0;
    repository.attach.mockImplementation(async () => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((resolve) => setImmediate(resolve));
      inFlight -= 1;
    });

    await run([1, 2, 3, 4], { category_ids: [10] });

    expect(peak).toBe(1);
  });
});

describe('MediaService.updateMany: location and visibility', () => {
  it('AC-4: resolves a place once and writes the same location_id on every row', async () => {
    await run([1, 2, 3], { location: PLACE });

    expect(locations.resolve).toHaveBeenCalledTimes(1);
    expect(locations.resolve).toHaveBeenCalledWith(PLACE);
    expect(repository.updateFieldsByIds.mock.calls).toEqual([[[1, 2, 3], USER_ID, { location_id: 55 }]]);
  });

  it('AC-4: location null sets location_id NULL without resolving anything', async () => {
    await run([1, 2], { location: null });

    expect(locations.resolve).not.toHaveBeenCalled();
    expect(repository.updateFieldsByIds.mock.calls).toEqual([[[1, 2], USER_ID, { location_id: null }]]);
  });

  it('AC-4: a place that cannot be resolved is a 422 and nothing is written', async () => {
    locations.resolve.mockRejectedValue(new Error('geocoder down'));

    await expect(
      run([1, 2], { location: PLACE, title: 'x', category_ids: [10], is_active: false }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    expectNoWrite();
  });

  it.each([true, false])('AC-5: is_active %s is written on every row', async (is_active) => {
    await run([1, 2], { is_active });

    expect(repository.updateFieldsByIds.mock.calls).toEqual([[[1, 2], USER_ID, { is_active }]]);
    expect(repository.attach).not.toHaveBeenCalled();
  });

  it('AC-1: combined fields go out in a single row write', async () => {
    await run([1, 2], { title: 'Dusk', location: null, is_active: false, category_ids: [10] });

    expect(repository.updateFieldsByIds.mock.calls).toEqual([
      [[1, 2], USER_ID, { title: 'Dusk', location_id: null, is_active: false }],
    ]);
    expect(repository.attach).toHaveBeenCalledTimes(2);
  });
});

describe('MediaService.updateMany: rejections happen before any write', () => {
  const everything = { title: 'x', category_ids: [10], location: PLACE, is_active: true };

  it.each([
    ['{}', {}],
    ['every key undefined', { title: undefined, category_ids: undefined, location: undefined, is_active: undefined }],
  ])('AC-6: an update of %s is a 400', async (_label, update) => {
    await expect(run([1], update)).rejects.toBeInstanceOf(BadRequestException);
    expectNoWrite();
    expect(repository.findManyByIdsWithCategories).not.toHaveBeenCalled();
  });

  it('AC-6: any unknown id is a 404', async () => {
    repository.findManyByIds.mockResolvedValue([row(1)]);

    await expect(run([1, 2], everything)).rejects.toBeInstanceOf(NotFoundException);
    expectNoWrite();
  });

  it('AC-6: any id owned by someone else is a 401', async () => {
    repository.findManyByIds.mockResolvedValue([row(1), row(2, { user_id: 8 })]);

    await expect(run([1, 2], everything)).rejects.toBeInstanceOf(UnauthorizedException);
    expectNoWrite();
    expect(locations.resolve).not.toHaveBeenCalled();
  });

  it('AC-6: any blocked media is a 401 "This content is blocked media"', async () => {
    repository.findManyByIds.mockResolvedValue([row(1), row(2, { blocked_at: new Date() })]);

    const failure = run([1, 2], everything);
    await expect(failure).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(failure).rejects.toThrow('This content is blocked media');
    expectNoWrite();
    expect(locations.resolve).not.toHaveBeenCalled();
  });

  it('AC-6: duplicated ids are not mistaken for unknown ones', async () => {
    await expect(run([1, 1, 1], { is_active: true })).resolves.toHaveLength(1);
    expect(repository.findManyByIds).toHaveBeenCalledWith([1]);
  });
});

describe('MediaService.updateMany: cache and edge purge', () => {
  it.each([
    ['a title', { title: 'x' }],
    ['categories only', { category_ids: [10] }],
    ['visibility', { is_active: false }],
    ['location removal', { location: null }],
  ])('AC-7: after %s every media drops its SEO cache and one artist purge is emitted', async (_label, update) => {
    await run([1, 2, 3], update);

    const keys = helpers.deleteCached.mock.calls.map(([key]) => String(key));
    expect(keys).toHaveLength(3);
    for (const id of [1, 2, 3]) expect(keys.filter((key) => key.includes(`pub-${id}`))).toHaveLength(1);
    expect(events.emit).toHaveBeenCalledTimes(1);
    expect(events.emit).toHaveBeenCalledWith(ARTIST_PUBLIC_PAGES_CHANGED_EVENT, expect.objectContaining({ userId: USER_ID }));
  });
});

describe('MediaService.updateMany: a failure partway through the categories', () => {
  it('AC-7/AC-9: rethrows, logs the failed step, and still purges every listed media and the artist once', async () => {
    const boom = new Error('pool exhausted');
    repository.attach.mockResolvedValueOnce(undefined).mockRejectedValueOnce(boom);

    await expect(run([1, 2, 3], { title: 'x', category_ids: [10] })).rejects.toBe(boom);

    const failed = lines('Batch media update failed');
    expect(failed).toHaveLength(1);
    expect(find(parsed(failed[0].text), 'step')).toBe('replace-categories');

    // The title row write and the first media's categories already landed, so all three are purged.
    expect(repository.updateFieldsByIds).toHaveBeenCalledTimes(1);
    const keys = helpers.deleteCached.mock.calls.map(([key]) => String(key));
    expect(keys).toHaveLength(3);
    for (const id of [1, 2, 3]) expect(keys.filter((key) => key.includes(`pub-${id}`))).toHaveLength(1);
    expect(events.emit).toHaveBeenCalledTimes(1);
    expect(events.emit).toHaveBeenCalledWith(ARTIST_PUBLIC_PAGES_CHANGED_EVENT, expect.objectContaining({ userId: USER_ID }));
  });
});

describe('MediaService.updateMany: purge rules around failures', () => {
  const noPurge = () => {
    expect(helpers.deleteCached).not.toHaveBeenCalled();
    expect(events.emit).not.toHaveBeenCalled();
  };

  it('AC-7: a cache delete that throws on the success path still emits the artist purge, and the request fails', async () => {
    const boom = new Error('redis down');
    helpers.deleteCached.mockResolvedValueOnce(undefined).mockRejectedValueOnce(boom);

    await expect(run([1, 2, 3], { is_active: false })).rejects.toBe(boom);

    expect(repository.updateFieldsByIds).toHaveBeenCalledTimes(1);
    expect(events.emit).toHaveBeenCalledTimes(1);
    expect(events.emit).toHaveBeenCalledWith(ARTIST_PUBLIC_PAGES_CHANGED_EVENT, expect.objectContaining({ userId: USER_ID }));
  });

  it('AC-7: a failed row write purges nothing and clears no cache', async () => {
    const boom = new Error('deadlock');
    repository.updateFieldsByIds.mockRejectedValue(boom);

    await expect(run([1, 2], { title: 'x', category_ids: [10] })).rejects.toBe(boom);

    expect(repository.attach).not.toHaveBeenCalled();
    noPurge();
  });

  it('AC-7: a failed first read of the batch purges nothing', async () => {
    const boom = new Error('connection reset');
    repository.findManyByIds.mockRejectedValue(boom);

    await expect(run([1, 2], { title: 'x' })).rejects.toBe(boom);

    expectNoWrite();
    noPurge();
  });

  it('AC-7: a failed up-front category lookup purges nothing', async () => {
    const boom = new Error('connection reset');
    repository.selectableCategoryIds.mockRejectedValue(boom);

    await expect(run([1, 2], { category_ids: [10] })).rejects.toBe(boom);

    expectNoWrite();
    noPurge();
  });

  // Documented behaviour (build-api.md): `written` is set before each step, because a step that
  // throws midway may already have deleted rows. A lookup failing on the first step therefore
  // purges once although nothing was written: harmless over-purge. Re-check after api-builder's round 2.
  it('AC-7: the first category step failing on its lookup purges every media once (over-purge, documented)', async () => {
    const boom = new Error('connection reset');
    repository.selectableCategoryIds.mockResolvedValueOnce([10]).mockRejectedValueOnce(boom);
    // The service's own replaceCategories reads again; with the mock failing there, attach is never reached.

    await expect(run([1, 2], { category_ids: [10] })).rejects.toBe(boom);

    expect(repository.attach).not.toHaveBeenCalled();
    expect(helpers.deleteCached).toHaveBeenCalledTimes(2);
    expect(events.emit).toHaveBeenCalledTimes(1);
  });
});

describe('MediaService.updateMany: logging', () => {
  const noSecrets = () => {
    const all = output.map((line) => line.text).join('\n');
    expect(all).not.toMatch(/SECRET/);
    expect(all).not.toContain('38.71667');
    expect(all).not.toContain('-9.13333');
    expect(all).not.toContain('Lisbon');
  };

  it('AC-9: a successful batch writes one success line with ids and field names only', async () => {
    await run([1, 2], { title: TITLE, location: PLACE, category_ids: [10], is_active: true });

    const success = lines('Batch media updated');
    expect(success).toHaveLength(1);
    const entry = parsed(success[0].text);
    expect(String(find(entry, 'level')).toLowerCase()).toBe('success');
    expect(find(entry, 'channel')).toBe('media');
    expect(find(entry, 'operation')).toBe('update-many');
    expect(find(entry, 'user_id')).toBe(USER_ID);
    expect(find(entry, 'media_count')).toBe(2);
    expect([...(find(entry, 'fields') as string[])].sort()).toEqual(['category_ids', 'is_active', 'location', 'title']);
    expect(find(entry, 'categories_applied')).toBe(1);
    expect(output.filter((line) => line.method === 'error')).toHaveLength(0);
    noSecrets();
  });

  it('AC-9: a category step failing mid-loop writes one error line with the partial state and rethrows', async () => {
    const boom = new Error('pool exhausted');
    repository.attach.mockResolvedValueOnce(undefined).mockRejectedValueOnce(boom);

    await expect(run([1, 2, 3], { title: TITLE, category_ids: [10] })).rejects.toBe(boom);

    const failed = lines('Batch media update failed');
    expect(failed).toHaveLength(1);
    expect(failed[0].method).toBe('error');
    const entry = parsed(failed[0].text);
    expect(String(find(entry, 'level')).toLowerCase()).toBe('error');
    expect(find(entry, 'operation')).toBe('update-many');
    expect(find(entry, 'step')).toBe('replace-categories');
    expect(find(entry, 'user_id')).toBe(USER_ID);
    expect(find(entry, 'media_id')).toBe(2);
    expect(find(entry, 'done')).toBe(1);
    expect(find(entry, 'media_count')).toBe(3);
    expect(repository.attach).toHaveBeenCalledTimes(2);
    expect(lines('Batch media updated')).toHaveLength(0);
    noSecrets();
  });

  it('AC-9: foreign media is one critical line without the other owner\'s ids', async () => {
    repository.findManyByIds.mockResolvedValue([row(1), row(987654, { user_id: 424242 })]);

    await expect(run([1, 987654], { title: TITLE, location: PLACE })).rejects.toBeInstanceOf(UnauthorizedException);

    const critical = lines('Batch media update on foreign media');
    expect(critical).toHaveLength(1);
    const entry = parsed(critical[0].text);
    expect(String(find(entry, 'level')).toLowerCase()).toBe('critical');
    expect(find(entry, 'user_id')).toBe(USER_ID);
    expect(find(entry, 'foreign_count')).toBe(1);
    expect(critical[0].text).not.toContain('424242');
    expect(critical[0].text).not.toContain('987654');
    noSecrets();
  });

  it('AC-9: an unresolvable place logs no coordinates from the batch lines', async () => {
    locations.resolve.mockRejectedValue(new Error('geocoder down'));

    await expect(run([1], { location: PLACE, title: TITLE })).rejects.toBeInstanceOf(UnprocessableEntityException);

    const all = output.map((line) => line.text).join('\n');
    expect(all).not.toContain('SECRETTITLE');
    expect(all).not.toContain('SECRETFORMATTED');
    expect(all).not.toContain('38.71667');
    expect(lines('Batch media updated')).toHaveLength(0);
  });
});

describe('MediaRepository.updateFieldsByIds', () => {
  const setup = () => {
    const query = {
      whereIn: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const instance = new MediaRepository({ pagination: null } as unknown as RequestService);
    const factory = vi.spyOn(instance as unknown as { query: () => unknown }, 'query').mockReturnValue(query);
    return { instance, query, factory };
  };

  it('AC-6: the one UPDATE is limited to the listed ids and guarded by the owner', async () => {
    const { instance, query } = setup();

    await instance.updateFieldsByIds([1, 2], USER_ID, { title: null, is_active: false });

    expect(query.whereIn).toHaveBeenCalledWith('id', [1, 2]);
    expect(query.where).toHaveBeenCalledWith('user_id', '=', USER_ID);
    expect(query.update).toHaveBeenCalledTimes(1);
    expect(query.update).toHaveBeenCalledWith(['title', 'is_active'], [null, false]);
  });

  it.each([
    ['no ids', [] as number[], { title: 'x' }],
    ['no fields', [1], {}],
    ['only undefined fields', [1], { title: undefined }],
  ])('AC-1: is a no-op with %s', async (_label, ids, fields) => {
    const { instance, factory } = setup();

    await instance.updateFieldsByIds(ids, USER_ID, fields);

    expect(factory).not.toHaveBeenCalled();
  });
});

describe('MediaRepository.selectableCategoryIds (AC-6)', () => {
  it('AC-6: enforces is_internal_only = false and drops TAGS and JOURNAL categories while keeping caller order', async () => {
    const query = {
      select: vi.fn().mockReturnThis(),
      whereIn: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue([
        { id: 1, type: 'DISCIPLINE' },
        { id: 2, type: 'ART_STYLE' },
        { id: 3, type: 'TECHNIQUE' },
        { id: 10, type: 'TAGS' },
        { id: 20, type: 'JOURNAL' },
      ]),
    };
    const tableSpy = vi.spyOn(Query, 'table').mockReturnValue(query as never);
    const instance = new MediaRepository({ pagination: null } as unknown as RequestService);

    const result = await instance.selectableCategoryIds([20, 3, 10, 1, 99, 2]);

    expect(tableSpy).toHaveBeenCalledWith(TABLES_ENUM.CATEGORIES);
    expect(query.whereIn).toHaveBeenCalledWith('id', [20, 3, 10, 1, 99, 2]);
    expect(query.where).toHaveBeenCalledWith('is_active', '=', true);
    expect(query.where).toHaveBeenCalledWith('is_internal_only', '=', false);
    // 20 (JOURNAL), 10 (TAGS), and 99 (filtered out by DB as is_internal_only/inactive) are dropped
    expect(result).toEqual([3, 1, 2]);
  });
});
