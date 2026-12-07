import type { Mock } from 'vitest';
import type { CollectionFullSchema } from '@repo/common-lib/schemas/collection';
import { RequestService } from 'src/common/services/request.service';
import { CollectionRepository } from './collection.repository';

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
 */
describe('CollectionRepository full read — media is_active', () => {
  const setup = (rows: CollectionFullSchema[]) => {
    const wheres: unknown[][] = [];
    const selects: unknown[][] = [];
    const query: Record<string, Mock> = {};
    query.where = vi.fn((...args: unknown[]) => {
      wheres.push(args);
      return query;
    });
    query.select = vi.fn((...args: unknown[]) => {
      selects.push(args);
      return query;
    });
    for (const method of ['join', 'orderBy']) {
      query[method] = vi.fn(() => query);
    }
    query.get = vi.fn().mockResolvedValue(rows);
    const repository = new CollectionRepository({ pagination: null, language: 'en' } as unknown as RequestService);
    vi.spyOn(repository as never, 'query').mockReturnValue(query as never);
    const mediaActiveFilters = () => wheres.filter(([column]) => column === 'media.is_active');
    return { repository, mediaActiveFilters, selects };
  };

  it('owner editor read returns private media with is_active false and does not filter them', async () => {
    const { repository, mediaActiveFilters } = setup([ACTIVE, PRIVATE]);

    const collection = await repository.getBySlug('dusk', 7, { includeInactive: true });

    expect(mediaActiveFilters()).toEqual([]);
    expect(collection?.media.map(({ id, is_active }) => ({ id, is_active }))).toEqual([
      { id: 11, is_active: true },
      { id: 12, is_active: false },
    ]);
  });

  it('public read by slug still filters inactive media and adds no is_active', async () => {
    const { repository, mediaActiveFilters } = setup([ACTIVE]);

    const collection = await repository.getBySlug('dusk', 7);

    expect(mediaActiveFilters()).toEqual([['media.is_active', '=', true]]);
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

  it('selects media.is_active under its collision alias', async () => {
    const { repository, selects } = setup([ACTIVE]);

    await repository.getBySlug('dusk', 7);

    const columns = selects[0][0] as string[];
    expect(columns).toContain('media.is_active as m_is_active');
    expect(columns).not.toContain('media.is_active');
  });
});
