import type { Mock } from 'vitest';
import type { FullPortfolioCollectionSchema } from '@repo/common-lib/schemas/collection';
import { RequestService } from 'src/common/services/request.service';
import { CollectionRepository } from '../collection.repository';

const row = (media: Partial<FullPortfolioCollectionSchema>): FullPortfolioCollectionSchema =>
  ({
    id: 3,
    slug: 'dusk',
    title: 'Dusk',
    user_id: 7,
    is_active: true,
    is_highlight: false,
    pc_position: 1,
    cm_position: 1,
    public_id: 'pub',
    thumbnail: 'thumbs/a.jpg',
    m_title: 'A',
    ...media,
  }) as FullPortfolioCollectionSchema;

const ACTIVE = row({ m_id: 11, m_is_active: true });
const PRIVATE = row({ m_id: 12, m_is_active: false, cm_position: 2 });

/** The media keys a portfolio-embedded collection has always carried (no `is_active`). */
const PORTFOLIO_COLLECTION_MEDIA_KEYS = [
  'aspect_ratio',
  'id',
  'is_highlight',
  'media_type',
  'position',
  'public_id',
  'seo_alt',
  'seo_description',
  'seo_filename',
  'seo_title',
  'shape',
  'thumbnail',
  'title',
  'url',
  'video_preview',
].sort();

const PORTFOLIO_COLLECTION_KEYS = [
  'blocked_at',
  'created_at',
  'description',
  'id',
  'is_active',
  'is_featured',
  'is_highlight',
  'is_indexable',
  'media',
  'position',
  'seo_description',
  'seo_generated_at',
  'seo_title',
  'slug',
  'title',
  'updated_at',
  'user_id',
].sort();

/**
 * `getPortfolioCollections` spreads `FULL_COLUMNS`, which now also selects `media.is_active as
 * m_is_active`. The portfolio payload must not change: same keys, still only active media.
 */
describe('CollectionRepository.getPortfolioCollections payload shape', () => {
  const setup = () => {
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
    // Honour the media filter, so dropping it would surface the private row.
    query.get = vi.fn(async () => {
      const filtered = wheres.some(([c, op, v]) => c === 'media.is_active' && op === '=' && v === true);
      return [ACTIVE, PRIVATE].filter((r) => !filtered || r.m_is_active);
    });
    const repository = new CollectionRepository({ pagination: null, language: 'en' } as unknown as RequestService);
    vi.spyOn(repository as never, 'query').mockReturnValue(query as never);
    return { repository, wheres, selects };
  };

  it('AC-2: embedded collections keep only active media and the media items have no is_active key', async () => {
    const { repository, wheres } = setup();

    const [collection] = await repository.getPortfolioCollections(5);

    expect(wheres.filter(([c]) => c === 'media.is_active')).toEqual([['media.is_active', '=', true]]);
    expect(collection.media.map((m) => m.id)).toEqual([11]);
    expect(Object.keys(collection.media[0]).sort()).toEqual(PORTFOLIO_COLLECTION_MEDIA_KEYS);
    expect(collection.media[0]).not.toHaveProperty('is_active');
  });

  it('AC-2: the embedded collection object keeps its key set and takes the portfolio position', async () => {
    const { repository } = setup();

    const [collection] = await repository.getPortfolioCollections(5);

    expect(Object.keys(collection).sort()).toEqual(PORTFOLIO_COLLECTION_KEYS);
    expect(collection.is_active).toBe(true);
    expect(collection.position).toBe(1);
  });

  it('AC-2: the new aliased column does not collide with collections.is_active in the select', async () => {
    const { repository, selects } = setup();

    await repository.getPortfolioCollections(5);

    const columns = selects[0][0] as string[];
    expect(columns).toContain('collections.is_active');
    expect(columns).toContain('media.is_active as m_is_active');
    expect(columns).not.toContain('media.is_active');
    expect(columns).toContain('portfolio_collection.position as pc_position');
  });
});
