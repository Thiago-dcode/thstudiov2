import { UserCollectionService } from '../user-collection.service';
import { CollectionRepository } from '../../collections/collection.repository';
import { UserRepository } from '../../users/users.repository';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';

const build = (description: string | null) => {
  const collectionRepository = {
    getPublicStateBySlug: vi.fn().mockResolvedValue({ is_public: true }),
    getSeoMetadataBySlug: vi.fn().mockResolvedValue({
      title: 'T',
      description,
      seo_title: null,
      seo_description: null,
      cover: null,
    }),
  };
  const helpers = {
    getAsset: vi.fn(async (p: string) => `signed:${p}`),
    cacheRemember: vi.fn(async (_key: string, fn: () => Promise<unknown>) => fn()),
  };
  return new UserCollectionService(
    collectionRepository as unknown as CollectionRepository,
    { findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
    helpers as unknown as Helpers,
    {} as unknown as PublicViewerService,
  );
};

describe('UserCollectionService.getSeoMetadata description', () => {
  it('flattens a rich-text description to plain text', async () => {
    const res = await build('<p><strong>Bold</strong> &amp; text</p><ul><li><p>one</p></li></ul>').getSeoMetadata('ana', 's');
    expect(res?.description).toBe('Bold & text one');
  });

  it('a legacy plain-text description only has its whitespace collapsed', async () => {
    const res = await build('First para\n\nSecond <para>').getSeoMetadata('ana', 's');
    expect(res?.description).toBe('First para Second <para>');
  });

  it('an empty description stays null', async () => {
    expect((await build(null).getSeoMetadata('ana', 's'))?.description).toBeNull();
    expect((await build('').getSeoMetadata('ana', 's'))?.description).toBeNull();
    expect((await build('<p><br></p>').getSeoMetadata('ana', 's'))?.description).toBeNull();
  });
});

/** D5, same as portfolios: emptiness and `noindex` come from a fresh state read, never the cached copy. */
describe('UserCollectionService.getSeoMetadata emptiness and noindex are per request', () => {
  const STALE_ENTRY = {
    title: 'T',
    description: null,
    seo_title: null,
    seo_description: null,
    cover_path: null,
    canonical_path: '/ana/collections/s',
    noindex: false,
  };

  const buildState = (state: { is_public: boolean } | null) => {
    const collectionRepository = {
      getPublicStateBySlug: vi.fn().mockResolvedValue(state),
      getSeoMetadataBySlug: vi.fn(),
    };
    const helpers = {
      getAsset: vi.fn(),
      cacheRemember: vi.fn().mockResolvedValue({ ...STALE_ENTRY }),
    };
    const svc = new UserCollectionService(
      collectionRepository as unknown as CollectionRepository,
      { findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
      helpers as unknown as Helpers,
      {} as unknown as PublicViewerService,
    );
    return { svc, collectionRepository, helpers };
  };

  it('AC-5: a cached entry with noindex false + a fresh null state (now empty) → null, and the cache is not touched', async () => {
    const { svc, collectionRepository, helpers } = buildState(null);
    expect(await svc.getSeoMetadata('ana', 's')).toBeNull();
    expect(collectionRepository.getPublicStateBySlug).toHaveBeenCalledWith('s', 7);
    expect(helpers.cacheRemember).not.toHaveBeenCalled();
  });

  it('AC-5: a fresh is_public false overrides the cached noindex false', async () => {
    const { svc } = buildState({ is_public: false });
    expect(await svc.getSeoMetadata('ana', 's')).toMatchObject({ title: 'T', noindex: true });
  });

  it('AC-5: refilled by a media change alone (fresh is_public true) → returned again with noindex false', async () => {
    const { svc, collectionRepository } = buildState(null);
    expect(await svc.getSeoMetadata('ana', 's')).toBeNull();
    collectionRepository.getPublicStateBySlug.mockResolvedValue({ is_public: true });
    expect(await svc.getSeoMetadata('ana', 's')).toMatchObject({ title: 'T', noindex: false });
  });
});
