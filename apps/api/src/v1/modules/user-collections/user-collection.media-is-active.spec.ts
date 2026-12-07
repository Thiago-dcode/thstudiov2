import type { Mock } from 'vitest';
import type { CollectionFullSchema } from '@repo/common-lib/schemas/collection';
import { RequestService } from 'src/common/services/request.service';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';
import { CollectionRepository } from '../collections/collection.repository';
import { UserRepository } from '../users/users.repository';
import { UserCollectionService } from './user-collection.service';

/** The media keys every public full-collection read has always returned (no `is_active`). */
const PUBLIC_MEDIA_KEYS = [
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

const row = (media: Partial<CollectionFullSchema>): CollectionFullSchema =>
  ({
    id: 3,
    slug: 'dusk',
    title: 'Dusk',
    user_id: 7,
    is_active: true,
    is_highlight: false,
    blocked_at: null,
    public_id: 'pub',
    thumbnail: 'thumbs/a.jpg',
    url: 'media/a.jpg',
    video_preview: null,
    m_title: 'A',
    cm_position: 1,
    ...media,
  }) as CollectionFullSchema;

const ACTIVE = row({ m_id: 11, m_is_active: true, cm_position: 1 });
const PRIVATE = row({ m_id: 12, m_is_active: false, cm_position: 2, m_title: 'B' });

/**
 * Real `UserCollectionService` over a real `CollectionRepository`. Only the DB query builder is faked,
 * and it honours the `media.is_active = true` WHERE so a missing filter would leak the private row.
 */
const setup = ({ canSeeHidden }: { canSeeHidden: boolean }) => {
  const wheres: unknown[][] = [];
  const query: Record<string, Mock> = {};
  query.where = vi.fn((...args: unknown[]) => {
    wheres.push(args);
    return query;
  });
  for (const method of ['select', 'join', 'orderBy', 'whereIn']) {
    query[method] = vi.fn(() => query);
  }
  query.get = vi.fn(async () => {
    const filtered = wheres.some(([c, op, v]) => c === 'media.is_active' && op === '=' && v === true);
    return [ACTIVE, PRIVATE].filter((r) => !filtered || r.m_is_active);
  });

  const repository = new CollectionRepository({ pagination: null, language: 'en' } as unknown as RequestService);
  vi.spyOn(repository as never, 'query').mockReturnValue(query as never);
  vi.spyOn(repository, 'getTagsByCollectionId').mockResolvedValue([] as never);

  const svc = new UserCollectionService(
    repository,
    { findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
    { getAsset: vi.fn(async (path: string) => `https://cdn/${path}`) } as unknown as Helpers,
    { canSeeHidden: vi.fn().mockResolvedValue(canSeeHidden) } as unknown as PublicViewerService,
  );
  const mediaActiveFilters = () => wheres.filter(([column]) => column === 'media.is_active');
  return { svc, mediaActiveFilters };
};

describe('UserCollectionService: media is_active on the owner read only', () => {
  it('AC-1: getForOwner returns every media with its real is_active, private ones included', async () => {
    const { svc, mediaActiveFilters } = setup({ canSeeHidden: true });

    const collection = await svc.getForOwner(7, 'dusk');

    expect(mediaActiveFilters()).toEqual([]);
    expect(collection.media.map(({ id, is_active, position }) => ({ id, is_active, position }))).toEqual([
      { id: 11, is_active: true, position: 1 },
      { id: 12, is_active: false, position: 2 },
    ]);
  });

  it('AC-1: the service asset mapping keeps is_active (it survives the thumbnail/url rewrite)', async () => {
    const { svc } = setup({ canSeeHidden: true });

    const collection = await svc.getForOwner(7, 'dusk');

    const priv = collection.media.find((m) => m.id === 12);
    expect(priv).toMatchObject({ is_active: false, thumbnail: 'https://cdn/thumbs/a.jpg' });
    expect(Object.keys(priv as object).sort()).toEqual([...PUBLIC_MEDIA_KEYS, 'is_active'].sort());
  });

  it('AC-2: the public page read (getByUsername) filters private media and has no is_active key', async () => {
    const { svc, mediaActiveFilters } = setup({ canSeeHidden: false });

    const collection = await svc.getByUsername('ana', 'dusk');

    expect(mediaActiveFilters()).toEqual([['media.is_active', '=', true]]);
    expect(collection?.media.map((m) => m.id)).toEqual([11]);
    expect(Object.keys(collection!.media[0]).sort()).toEqual(PUBLIC_MEDIA_KEYS);
  });

  it('AC-2: the owner viewing their own public page still gets the public shape (no is_active, no private media)', async () => {
    const { svc, mediaActiveFilters } = setup({ canSeeHidden: true });

    const collection = await svc.getByUsername('ana', 'dusk');

    expect(mediaActiveFilters()).toEqual([['media.is_active', '=', true]]);
    expect(collection?.media.map((m) => m.id)).toEqual([11]);
    expect(collection!.media[0]).not.toHaveProperty('is_active');
  });

  it('AC-2: getById without visibility (non-owner reads) keeps the filter and the shape', async () => {
    const { svc, mediaActiveFilters } = setup({ canSeeHidden: false });

    const collection = await svc.getById(7, 'dusk');

    expect(mediaActiveFilters()).toEqual([['media.is_active', '=', true]]);
    expect(collection.media).toHaveLength(1);
    expect(Object.keys(collection.media[0]).sort()).toEqual(PUBLIC_MEDIA_KEYS);
  });
});
