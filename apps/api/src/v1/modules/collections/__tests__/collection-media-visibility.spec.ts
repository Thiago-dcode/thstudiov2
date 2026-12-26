import type { Mock } from 'vitest';
import type { CollectionFullSchema } from '@repo/common-lib/schemas/collection';
import { RequestService } from 'src/common/services/request.service';
import { CollectionRepository } from '../collection.repository';

const row = (media: Partial<CollectionFullSchema>): CollectionFullSchema => ({
  id: 3,
  slug: 'dusk',
  title: 'Dusk',
  user_id: 7,
  is_active: true,
  cm_position: 1,
  ...media,
} as CollectionFullSchema);

const ACTIVE = row({ m_id: 11, m_is_active: true });
const PRIVATE = row({ m_id: 12, m_is_active: false, cm_position: 2 });

/**
 * The owner's editor loads switched-off media too and needs `is_active` to mark them. Public full
 * reads keep filtering them in SQL and keep their media shape (no `is_active`).
 *
 * The slug reads put the media filters in the media LEFT JOIN's ON clause, never in WHERE, so a
 * collection with no visible media still has a row (the owner can open it). The public read then
 * drops it explicitly with the has-visible-media WHERE.
 */
describe('CollectionRepository full read — media is_active', () => {
  const setup = (rows: CollectionFullSchema[]) => {
    const wheres: unknown[][] = [];
    const selects: unknown[][] = [];
    const joins: unknown[][] = [];
    const query: Record<string, Mock> = {};
    query.where = vi.fn((...args: unknown[]) => {
      wheres.push(args);
      return query;
    });
    query.select = vi.fn((...args: unknown[]) => {
      selects.push(args);
      return query;
    });
    query.join = vi.fn((...args: unknown[]) => {
      joins.push(args);
      return query;
    });
    for (const method of ['orderBy']) {
      query[method] = vi.fn(() => query);
    }
    query.get = vi.fn().mockResolvedValue(rows);
    const repository = new CollectionRepository({ pagination: null, language: 'en' } as unknown as RequestService);
    vi.spyOn(repository as never, 'query').mockReturnValue(query as never);
    const mediaActiveFilters = () => wheres.filter(([column]) => column === 'media.is_active');
    const mediaWheres = () => wheres.filter(([column]) => String(column).startsWith('media.'));
    const mediaOn = () => String(joins.find(([, table]) => table === 'media')?.[4] ?? '');
    const hasMediaWheres = () => wheres.filter(([column]) => String(column).includes('hv_cm'));
    return { repository, mediaActiveFilters, mediaWheres, mediaOn, hasMediaWheres, selects };
  };

  it('owner editor read returns private media with is_active false and does not filter them', async () => {
    const { repository, mediaWheres, mediaOn, hasMediaWheres } = setup([ACTIVE, PRIVATE]);

    const collection = await repository.getBySlugForOwner('dusk', 7);

    expect(mediaWheres()).toEqual([]);
    expect(hasMediaWheres()).toEqual([]);
    expect(mediaOn()).not.toContain('media.is_active');
    expect(mediaOn()).toContain('media.requested_to_delete_at IS NULL');
    expect(mediaOn()).toContain('media.blocked_at IS NULL');
    expect(collection?.media.map(({ id, is_active }) => ({ id, is_active }))).toEqual([
      { id: 11, is_active: true },
      { id: 12, is_active: false },
    ]);
  });

  it('public read by slug still filters inactive media and adds no is_active', async () => {
    const { repository, mediaWheres, mediaOn, hasMediaWheres } = setup([ACTIVE]);

    const collection = await repository.getPublicBySlug('dusk', 7);

    expect(mediaWheres()).toEqual([]);
    expect(mediaOn()).toContain('media.is_active = true');
    expect(hasMediaWheres()).toHaveLength(1);
    expect(hasMediaWheres()[0].slice(1)).toEqual(['=', true]);
    expect(collection?.media).toHaveLength(1);
    expect(collection?.media[0]).not.toHaveProperty('is_active');
  });

  it('full read by id (the SEO writer) keeps the filter and the shape', async () => {
    const { repository, mediaActiveFilters } = setup([ACTIVE]);

    const collection = await repository.getFullById(3);

    expect(mediaActiveFilters()).toEqual([['media.is_active', '=', true]]);
    expect(collection?.media).toHaveLength(1);
    expect(collection?.media[0]).not.toHaveProperty('is_active');
  });

  it('an owner collection whose media are all hidden still loads, with an empty list', async () => {
    const { repository } = setup([row({ m_id: null })]);

    const collection = await repository.getBySlugForOwner('dusk', 7);

    expect(collection).toMatchObject({ id: 3, slug: 'dusk' });
    expect(collection?.media).toEqual([]);
  });

  it('selects media.is_active under its collision alias', async () => {
    const { repository, selects } = setup([ACTIVE]);

    await repository.getPublicBySlug('dusk', 7);

    const columns = selects[0][0] as string[];
    expect(columns).toContain('media.is_active as m_is_active');
    expect(columns).not.toContain('media.is_active');
  });
});
