import { consoleRequestService } from 'src/common/testing/console-logger';
import { JournalsService } from '../journals.service';

const build = (language: string | null = 'EN') => {
  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'language', {
    get: () => language,
    configurable: true,
  });
  let stored: unknown = null;
  Object.defineProperty(requestService, 'pagination', {
    get: () => stored,
    set: (v) => {
      stored = v;
    },
    configurable: true,
  });

  const journalsRepository = {
    findPage: vi.fn().mockResolvedValue({
      rows: [],
      pagination: { current_page: 1, last_page: 1, per_page: 10, total: 0 },
    }),
    findPublicCategories: vi
      .fn()
      .mockResolvedValue([{ id: 1, name: 'Process', slug: 'process', journal_count: 2 }]),
  };

  const service = new JournalsService(
    journalsRepository as never,
    {} as never,
    requestService as never,
    { isAdmin: vi.fn(), get: vi.fn(), canSeeHidden: vi.fn() } as never,
    { setAsset: vi.fn(), getAsset: vi.fn(), deleteAsset: vi.fn() } as never,
    { moderateContent: vi.fn() } as never,
    { assertCategoriesAllowedForUser: vi.fn() } as never,
    {
      canonicalizeContent: vi.fn(async (_id: unknown, _userId: unknown, content: unknown) => content),
      resolveContent: vi.fn(async (_id: unknown, content: unknown) => ({ content, dropped: 0 })),
      findByJournal: vi.fn().mockResolvedValue([]),
      deleteUnreferenced: vi.fn().mockResolvedValue({ removed: 0, failures: [] }),
      removeAll: vi.fn().mockResolvedValue({ removed: 0, failures: [] }),
    } as never,
  );
  return { service, journalsRepository, requestService };
};

describe('JournalsService public categories + filters (journals-index-categories)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC-3: findPublicCategories passes the request language to the repository', async () => {
    const { service, journalsRepository } = build('ES');
    const result = await service.findPublicCategories();
    expect(journalsRepository.findPublicCategories).toHaveBeenCalledWith('ES');
    expect(result).toEqual([{ id: 1, name: 'Process', slug: 'process', journal_count: 2 }]);
  });

  it('AC-3: findPublicCategories falls back to the default language (EN) when the request has none', async () => {
    const { service, journalsRepository } = build(null);
    await service.findPublicCategories();
    expect(journalsRepository.findPublicCategories).toHaveBeenCalledTimes(1);
    expect(journalsRepository.findPublicCategories).toHaveBeenCalledWith('EN');
  });

  it('AC-3: findPublicCategories returns [] when the repository has none', async () => {
    const { service, journalsRepository } = build();
    journalsRepository.findPublicCategories.mockResolvedValueOnce([]);
    await expect(service.findPublicCategories()).resolves.toEqual([]);
  });

  it('AC-5: findAllPublic forwards category_slug as categorySlug and keeps the public-only flags', async () => {
    const { service, journalsRepository } = build();
    await service.findAllPublic({ page: 1, per_page: 12, category_slug: 'process' } as never);

    expect(journalsRepository.findPage).toHaveBeenCalledWith(
      expect.objectContaining({
        isOfficial: true,
        includeInactive: false,
        visibleAccountsOnly: true,
        categorySlug: 'process',
      }),
    );
  });

  it('AC-6: findAllPublic forwards q as search (trimmed) and combines with category_slug', async () => {
    const { service, journalsRepository } = build();
    await service.findAllPublic({ q: '  cafe ', category_slug: 'news', page: 2 } as never);

    const arg = journalsRepository.findPage.mock.calls[0][0];
    expect(arg.search).toBe('cafe');
    expect(arg.categorySlug).toBe('news');
    expect(arg.isOfficial).toBe(true);
    expect(arg.pagination).toMatchObject({ page: 2 });
  });

  it('AC-6: whitespace-only or empty q becomes no search', async () => {
    const { service, journalsRepository } = build();
    await service.findAllPublic({ q: '   ' } as never);
    await service.findAllPublic({ q: '' } as never);
    await service.findAllPublic({} as never);
    for (const call of journalsRepository.findPage.mock.calls) {
      expect(call[0].search).toBeUndefined();
    }
  });

  it('AC-6: a caller-supplied is_official/is_active cannot widen the public list', async () => {
    const { service, journalsRepository } = build();
    await service.findAllPublic({ q: 'x', is_official: false, is_active: false } as never);
    const arg = journalsRepository.findPage.mock.calls[0][0];
    expect(arg.isOfficial).toBe(true);
    expect(arg.includeInactive).toBe(false);
    expect(arg.visibleAccountsOnly).toBe(true);
  });

  it('AC-7: findAllForOwner does not forward q or category_slug', async () => {
    const { service, journalsRepository, requestService } = build();
    Object.defineProperty(requestService, 'user', {
      get: () => ({ id: 7 }),
      configurable: true,
    });
    await service.findAllForOwner({ q: 'x', category_slug: 'news', page: 1 } as never);
    const arg = journalsRepository.findPage.mock.calls[0][0];
    expect(arg.search).toBeUndefined();
    expect(arg.categorySlug).toBeUndefined();
  });
});
