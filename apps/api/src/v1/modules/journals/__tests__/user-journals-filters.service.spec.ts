import { NotFoundException } from '@nestjs/common';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { JournalsService } from '../journals.service';

const build = (opts: { language?: string | null; user?: { id: number } | null; canSeeHidden?: boolean } = {}) => {
  const language = opts.language === undefined ? 'EN' : opts.language;
  const user = opts.user === undefined ? { id: 42, username: 'ana' } : opts.user;
  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'language', { get: () => language, configurable: true });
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
      pagination: { current_page: 1, last_page: 1, per_page: 12, total: 0 },
    }),
    findPublicCategories: vi
      .fn()
      .mockResolvedValue([{ id: 1, name: 'Process', slug: 'process', journal_count: 2 }]),
  };
  const userRepository = { findByUsernameCompact: vi.fn().mockResolvedValue(user) };
  const publicViewer = {
    isAdmin: vi.fn(),
    get: vi.fn(),
    canSeeHidden: vi.fn().mockResolvedValue(opts.canSeeHidden ?? false),
  };

  const service = new JournalsService(
    journalsRepository as never,
    userRepository as never,
    requestService as never,
    publicViewer as never,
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
  return { service, journalsRepository, userRepository, publicViewer };
};

describe('JournalsService artist filters (artist-journals-filters)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('findAllByUsername', () => {
    it('AC-1/AC-7: forwards category_slug as categorySlug and keeps the artist scope arguments', async () => {
      const { service, journalsRepository } = build();
      await service.findAllByUsername('ana', { page: 1, per_page: 12, category_slug: 'process' } as never);

      expect(journalsRepository.findPage).toHaveBeenCalledWith(
        expect.objectContaining({
          isOfficial: false,
          userId: 42,
          visibleAccountsOnly: false,
          includeInactive: false,
          categorySlug: 'process',
        }),
      );
    });

    it('AC-1: an unknown slug is passed through and yields an empty page, not a 404', async () => {
      const { service, journalsRepository } = build();
      journalsRepository.findPage.mockResolvedValueOnce({
        rows: [],
        pagination: { current_page: 1, last_page: 1, per_page: 12, total: 0 },
      });
      await expect(
        service.findAllByUsername('ana', { category_slug: 'nope' } as never),
      ).resolves.toEqual([]);
    });

    it('AC-2: forwards q as trimmed search and combines with category_slug and page', async () => {
      const { service, journalsRepository } = build();
      await service.findAllByUsername('ana', {
        q: '  cafe ',
        category_slug: 'news',
        page: 3,
        per_page: 12,
      } as never);

      const arg = journalsRepository.findPage.mock.calls[0][0];
      expect(arg.search).toBe('cafe');
      expect(arg.categorySlug).toBe('news');
      expect(arg.pagination).toEqual({ paginated: true, page: 3, per_page: 12 });
    });

    it('AC-3: blank or missing q becomes no search', async () => {
      const { service, journalsRepository } = build();
      await service.findAllByUsername('ana', { q: '   ' } as never);
      await service.findAllByUsername('ana', { q: '' } as never);
      await service.findAllByUsername('ana', {} as never);
      for (const call of journalsRepository.findPage.mock.calls) {
        expect(call[0].search).toBeUndefined();
        expect(call[0].categorySlug).toBeUndefined();
      }
    });

    it('AC-4: anonymous caller never includes inactive journals and cannot widen to official', async () => {
      const { service, journalsRepository } = build({ canSeeHidden: false });
      await service.findAllByUsername('ana', { is_official: true, is_active: false } as never);
      const arg = journalsRepository.findPage.mock.calls[0][0];
      expect(arg.includeInactive).toBe(false);
      expect(arg.isOfficial).toBe(false);
      expect(arg.userId).toBe(42);
    });

    it('AC-4: owner/admin sees drafts unless is_active=true is passed', async () => {
      const { service, journalsRepository } = build({ canSeeHidden: true });
      await service.findAllByUsername('ana', {} as never);
      await service.findAllByUsername('ana', { is_active: true } as never);
      await service.findAllByUsername('ana', { is_active: false } as never);
      expect(journalsRepository.findPage.mock.calls[0][0].includeInactive).toBe(true);
      expect(journalsRepository.findPage.mock.calls[1][0].includeInactive).toBe(false);
      expect(journalsRepository.findPage.mock.calls[2][0].includeInactive).toBe(true);
    });

    it('AC-1: 404 Artist not found for an unknown user, and no query runs', async () => {
      const { service, journalsRepository } = build({ user: null });
      await expect(service.findAllByUsername('ghost', {} as never)).rejects.toThrow(
        NotFoundException,
      );
      expect(journalsRepository.findPage).not.toHaveBeenCalled();
    });
  });

  describe('findCategoriesByUsername', () => {
    it('AC-5: 404 for an unknown artist and no categories query', async () => {
      const { service, journalsRepository } = build({ user: null });
      await expect(service.findCategoriesByUsername('ghost')).rejects.toThrow('Artist not found');
      expect(journalsRepository.findPublicCategories).not.toHaveBeenCalled();
    });

    it('AC-5: scopes the categories to the artist id with the request language', async () => {
      const { service, journalsRepository, userRepository } = build({ language: 'ES' });
      const result = await service.findCategoriesByUsername('ana');
      expect(userRepository.findByUsernameCompact).toHaveBeenCalledWith('ana');
      expect(journalsRepository.findPublicCategories).toHaveBeenCalledWith('ES', { ownerId: 42 });
      expect(result).toEqual([{ id: 1, name: 'Process', slug: 'process', journal_count: 2 }]);
    });

    it('AC-5: falls back to EN when the request has no language, and returns [] for no journals', async () => {
      const { service, journalsRepository } = build({ language: null });
      journalsRepository.findPublicCategories.mockResolvedValueOnce([]);
      await expect(service.findCategoriesByUsername('ana')).resolves.toEqual([]);
      expect(journalsRepository.findPublicCategories).toHaveBeenCalledWith('EN', { ownerId: 42 });
    });

    it('AC-6: the official findPublicCategories still calls the repository without a scope', async () => {
      const { service, journalsRepository } = build();
      await service.findPublicCategories();
      expect(journalsRepository.findPublicCategories).toHaveBeenCalledWith('EN');
    });
  });
});
