import { UserPortfolioService } from '../user-portfolio.service';
import { PortfolioRepository } from '../../portfolios/portfolio.repository';
import { UserRepository } from '../../users/users.repository';
import { CollectionService } from '../../collections/collection.service';
import { Helpers } from 'src/common/services/helpers.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';

const build = (description: string | null) => {
  const portfolioRepository = {
    getPublicStateBySlug: vi.fn().mockResolvedValue({ is_public: true }),
    getSeoMetadataBySlug: vi.fn().mockResolvedValue({
      title: 'T',
      description,
      seo_title: null,
      seo_description: null,
      thumbnail: null,
    }),
  };
  const helpers = {
    getAsset: vi.fn(async (p: string) => `signed:${p}`),
    cacheRemember: vi.fn(async (_key: string, fn: () => Promise<unknown>) => fn()),
  };
  return new UserPortfolioService(
    portfolioRepository as unknown as PortfolioRepository,
    { findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
    {} as unknown as CollectionService,
    helpers as unknown as Helpers,
    {} as unknown as PublicViewerService,
  );
};

describe('UserPortfolioService.getSeoMetadata description', () => {
  it('AC-10: flattens a rich-text description to plain text', async () => {
    const res = await build('<p><strong>Bold</strong> &amp; text</p><ul><li><p>one</p></li></ul>').getSeoMetadata('ana', 's');
    expect(res?.description).toBe('Bold & text one');
  });

  it('AC-10: a legacy plain-text description only has its whitespace collapsed', async () => {
    const res = await build('First para\n\nSecond <para>').getSeoMetadata('ana', 's');
    expect(res?.description).toBe('First para Second <para>');
  });

  it('AC-10: an empty description stays null', async () => {
    expect((await build(null).getSeoMetadata('ana', 's'))?.description).toBeNull();
    expect((await build('').getSeoMetadata('ana', 's'))?.description).toBeNull();
    expect((await build('<p><br></p>').getSeoMetadata('ana', 's'))?.description).toBeNull();
  });
});

/**
 * D5: whether the portfolio exists publicly (not empty) and its `noindex` are read fresh every call;
 * the 24h cache only holds the copy. The cache stand-in returns an entry written while the
 * portfolio still had media (`noindex: false` inside it, as pre-deploy entries carried).
 */
describe('UserPortfolioService.getSeoMetadata emptiness and noindex are per request', () => {
  const STALE_ENTRY = {
    title: 'T',
    description: null,
    seo_title: null,
    seo_description: null,
    thumbnail_path: null,
    canonical_path: '/ana/portfolios/s',
    noindex: false,
  };

  const buildState = (state: { is_public: boolean } | null) => {
    const portfolioRepository = {
      getPublicStateBySlug: vi.fn().mockResolvedValue(state),
      getSeoMetadataBySlug: vi.fn(),
    };
    const helpers = {
      getAsset: vi.fn(),
      cacheRemember: vi.fn().mockResolvedValue({ ...STALE_ENTRY }),
    };
    const svc = new UserPortfolioService(
      portfolioRepository as unknown as PortfolioRepository,
      { findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'ana' }) } as unknown as UserRepository,
      {} as unknown as CollectionService,
      helpers as unknown as Helpers,
      {} as unknown as PublicViewerService,
    );
    return { svc, portfolioRepository, helpers };
  };

  it('AC-5: a cached entry with noindex false + a fresh null state (now empty) → null, and the cache is not touched', async () => {
    const { svc, portfolioRepository, helpers } = buildState(null);
    expect(await svc.getSeoMetadata('ana', 's')).toBeNull();
    expect(portfolioRepository.getPublicStateBySlug).toHaveBeenCalledWith('s', 7);
    // Never reads (or writes a null into) the cache for an empty portfolio.
    expect(helpers.cacheRemember).not.toHaveBeenCalled();
  });

  it('AC-5: a fresh is_public false overrides the cached noindex false', async () => {
    const { svc } = buildState({ is_public: false });
    expect(await svc.getSeoMetadata('ana', 's')).toMatchObject({ title: 'T', noindex: true });
  });

  it('AC-5: refilled by a media change alone (fresh is_public true) → returned again with noindex false', async () => {
    const { svc, portfolioRepository } = buildState(null);
    expect(await svc.getSeoMetadata('ana', 's')).toBeNull();
    portfolioRepository.getPublicStateBySlug.mockResolvedValue({ is_public: true });
    expect(await svc.getSeoMetadata('ana', 's')).toMatchObject({ title: 'T', noindex: false });
  });

  it('AC-5: the state is read on every call, never from the cache', async () => {
    const { svc, portfolioRepository } = buildState({ is_public: true });
    await svc.getSeoMetadata('ana', 's');
    await svc.getSeoMetadata('ana', 's');
    expect(portfolioRepository.getPublicStateBySlug).toHaveBeenCalledTimes(2);
  });
});
