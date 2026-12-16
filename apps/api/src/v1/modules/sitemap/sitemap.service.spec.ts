import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from 'src/common/decorators/public.decorator';
import { AppTokenGuard } from 'src/common/guards/app-token.guard';
import { SitemapController } from './sitemap.controller';
import { SitemapService } from './sitemap.service';

const buildService = () => {
  const userRepository = {
    countSitemapArtists: vi.fn().mockResolvedValue(10),
    getSitemapArtists: vi.fn().mockResolvedValue([]),
  };
  const portfolioRepository = {
    countSitemapPortfolios: vi.fn().mockResolvedValue(20),
    getSitemapPortfolios: vi.fn().mockResolvedValue([]),
  };
  const collectionRepository = {
    countSitemapCollections: vi.fn().mockResolvedValue(5),
    getSitemapCollections: vi.fn().mockResolvedValue([]),
  };
  const serviceRepository = {
    countSitemapServices: vi.fn().mockResolvedValue(3),
    getSitemapServices: vi.fn().mockResolvedValue([]),
  };
  const mediaRepository = {
    countSitemapMedia: vi.fn().mockResolvedValue(100),
    getSitemapMedia: vi.fn().mockResolvedValue([]),
  };
  const journalsRepository = {
    countSitemapJournals: vi.fn().mockResolvedValue(12),
    getSitemapJournals: vi.fn().mockResolvedValue([]),
    countSitemapInternalJournals: vi.fn().mockResolvedValue(4),
    getSitemapInternalJournals: vi.fn().mockResolvedValue([]),
  };
  const helpers = {
    getAsset: vi.fn().mockImplementation(async (path: string) => `https://cdn.example.com/${path}`),
  };

  const service = new SitemapService(
    userRepository as never,
    portfolioRepository as never,
    collectionRepository as never,
    serviceRepository as never,
    mediaRepository as never,
    journalsRepository as never,
    helpers as never,
  );

  return {
    service,
    userRepository,
    portfolioRepository,
    collectionRepository,
    serviceRepository,
    mediaRepository,
    journalsRepository,
    helpers,
  };
};

describe('SitemapService (AC-3)', () => {
  it('AC-3: counts() includes journals and internal_journals from journalsRepository', async () => {
    const { service, journalsRepository } = buildService();

    const counts = await service.counts();

    expect(journalsRepository.countSitemapJournals).toHaveBeenCalledTimes(1);
    expect(journalsRepository.countSitemapInternalJournals).toHaveBeenCalledTimes(1);
    expect(counts).toEqual({
      artists: 10,
      portfolios: 20,
      collections: 5,
      services: 3,
      media: 100,
      journals: 12,
      internal_journals: 4,
    });
  });

  it('AC-3: journals(page, perPage) paginates and signs non-null cover_image keys into images[]', async () => {
    const { service, journalsRepository, helpers } = buildService();
    journalsRepository.getSitemapJournals.mockResolvedValue([
      {
        username: 'ada',
        slug: 'light-in-lisbon',
        updated_at: '2026-12-14T10:00:00.000Z',
        cover_image: 'users/pub-7/journals/light/cover.webp',
      },
      {
        username: 'ada',
        slug: 'text-only',
        updated_at: '2026-12-13T10:00:00.000Z',
        cover_image: null,
      },
    ]);

    const items = await service.journals(2, 500);

    expect(journalsRepository.getSitemapJournals).toHaveBeenCalledWith(500, 1000);
    expect(helpers.getAsset).toHaveBeenCalledTimes(1);
    expect(helpers.getAsset).toHaveBeenCalledWith('users/pub-7/journals/light/cover.webp');
    expect(items).toEqual([
      {
        username: 'ada',
        slug: 'light-in-lisbon',
        updated_at: '2026-12-14T10:00:00.000Z',
        images: ['https://cdn.example.com/users/pub-7/journals/light/cover.webp'],
      },
      {
        username: 'ada',
        slug: 'text-only',
        updated_at: '2026-12-13T10:00:00.000Z',
        images: [],
      },
    ]);
  });

  it('AC-3: journals() clamps perPage to MAX_PER_PAGE (5000) and defaults negative page to 0', async () => {
    const { service, journalsRepository } = buildService();

    await service.journals(-3, 99999);

    expect(journalsRepository.getSitemapJournals).toHaveBeenCalledWith(5000, 0);
  });

  it('AC-3: internalJournals(page, perPage) paginates and signs non-null cover_image keys into images[] (empty array when null)', async () => {
    const { service, journalsRepository, helpers } = buildService();
    journalsRepository.getSitemapInternalJournals.mockResolvedValue([
      {
        slug: 'platform-launch',
        updated_at: '2026-12-14T10:00:00.000Z',
        cover_image: 'users/pub-1/journals/launch/cover.webp',
      },
      {
        slug: 'text-only-update',
        updated_at: '2026-12-13T10:00:00.000Z',
        cover_image: null,
      },
    ]);

    const items = await service.internalJournals(2, 500);

    expect(journalsRepository.getSitemapInternalJournals).toHaveBeenCalledWith(500, 1000);
    expect(helpers.getAsset).toHaveBeenCalledTimes(1);
    expect(helpers.getAsset).toHaveBeenCalledWith('users/pub-1/journals/launch/cover.webp');
    expect(items).toEqual([
      {
        slug: 'platform-launch',
        updated_at: '2026-12-14T10:00:00.000Z',
        images: ['https://cdn.example.com/users/pub-1/journals/launch/cover.webp'],
      },
      {
        slug: 'text-only-update',
        updated_at: '2026-12-13T10:00:00.000Z',
        images: [],
      },
    ]);
  });

  it('AC-3: internalJournals() clamps perPage to MAX_PER_PAGE (5000) and defaults negative page to 0', async () => {
    const { service, journalsRepository } = buildService();

    await service.internalJournals(-3, 99999);

    expect(journalsRepository.getSitemapInternalJournals).toHaveBeenCalledWith(5000, 0);
  });
});

describe('SitemapController journals endpoint (AC-3)', () => {
  const proto = SitemapController.prototype;

  it('AC-3: exposes @Public GET /sitemap/journals guarded by AppTokenGuard', () => {
    expect(Reflect.getMetadata(PATH_METADATA, SitemapController)).toBe('sitemap');
    const guards = Reflect.getMetadata(GUARDS_METADATA, SitemapController) as unknown[];
    expect(guards).toContain(AppTokenGuard);

    expect(Reflect.getMetadata(PATH_METADATA, proto.journals)).toBe('journals');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.journals)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.journals)).toBe(true);
  });

  it('AC-3: delegates GET /sitemap/journals query params to SitemapService.journals', async () => {
    const sitemapService = {
      journals: vi.fn().mockResolvedValue([]),
    };
    const controller = new SitemapController(sitemapService as never);

    await controller.journals('1', '2000');

    expect(sitemapService.journals).toHaveBeenCalledWith(1, 2000);
  });

  it('AC-3: exposes @Public GET /sitemap/internal-journals guarded by AppTokenGuard', () => {
    expect(Reflect.getMetadata(PATH_METADATA, SitemapController)).toBe('sitemap');
    const guards = Reflect.getMetadata(GUARDS_METADATA, SitemapController) as unknown[];
    expect(guards).toContain(AppTokenGuard);

    expect(Reflect.getMetadata(PATH_METADATA, proto.internalJournals)).toBe('internal-journals');
    expect(Reflect.getMetadata(METHOD_METADATA, proto.internalJournals)).toBe(RequestMethod.GET);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, proto.internalJournals)).toBe(true);
  });

  it('AC-3: delegates GET /sitemap/internal-journals query params to SitemapService.internalJournals', async () => {
    const sitemapService = {
      internalJournals: vi.fn().mockResolvedValue([]),
    };
    const controller = new SitemapController(sitemapService as never);

    await controller.internalJournals('1', '2000');

    expect(sitemapService.internalJournals).toHaveBeenCalledWith(1, 2000);
  });
});
