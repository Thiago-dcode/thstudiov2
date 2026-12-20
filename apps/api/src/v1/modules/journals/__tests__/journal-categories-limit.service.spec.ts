import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { JournalsService } from '../journals.service';

const USER = { id: 7, public_id: 'u7' };

const build = () => {
  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'user', { get: () => USER, configurable: true });
  Object.defineProperty(requestService, 'language', { get: () => 'EN', configurable: true });

  const full = { id: 11, slug: 'a', cover_image: null, categories: [] };
  const journalsRepository = {
    findById: vi.fn().mockResolvedValue({
      id: 11,
      user_id: USER.id,
      slug: 'a',
      cover_image: null,
      is_official: false,
      published_at: null,
    }),
    slugExists: vi.fn().mockResolvedValue(false),
    createJournal: vi.fn().mockResolvedValue({ id: 11, slug: 'a' }),
    updateForOwner: vi.fn().mockResolvedValue({ id: 11 }),
    syncCategories: vi.fn().mockResolvedValue(undefined),
    findFullById: vi.fn().mockResolvedValue(full),
  };
  const categoriesService = {
    assertCategoriesAllowedForUser: vi.fn(async (ids: number[]) => ids),
  };

  const service = new JournalsService(
    journalsRepository as never,
    {} as never,
    requestService as never,
    { isAdmin: vi.fn().mockReturnValue(false) } as never,
    { setAsset: vi.fn(), getAsset: vi.fn(), deleteAsset: vi.fn() } as never,
    { moderateContent: vi.fn() } as never,
    categoriesService as never,
    {
      canonicalizeContent: vi.fn(async (_id: unknown, _userId: unknown, content: unknown) => content),
      resolveContent: vi.fn(async (_id: unknown, content: unknown) => ({ content, dropped: 0 })),
      findByJournal: vi.fn().mockResolvedValue([]),
      deleteUnreferenced: vi.fn().mockResolvedValue({ removed: 0, failures: [] }),
      removeAll: vi.fn().mockResolvedValue({ removed: 0, failures: [] }),
    } as never,
  );
  return { service, journalsRepository, categoriesService };
};

const content = { type: 'doc', content: [] } as never;

describe('JournalsService categories limit (journal-categories-limit)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('AC-2: create with valid ids validates them as JOURNAL-only and syncs once', async () => {
    const { service, journalsRepository, categoriesService } = build();
    await service.create({ title: 'T', content, category_ids: [3, 4] } as never);

    expect(categoriesService.assertCategoriesAllowedForUser).toHaveBeenCalledWith(
      [3, 4],
      USER,
      { requireAllExist: true, allowedTypes: ['JOURNAL'] },
    );
    expect(journalsRepository.syncCategories).toHaveBeenCalledTimes(1);
    expect(journalsRepository.syncCategories).toHaveBeenCalledWith(11, [3, 4]);
  });

  it('AC-2: create with a non-existent id propagates 400 and creates nothing', async () => {
    const { service, journalsRepository, categoriesService } = build();
    categoriesService.assertCategoriesAllowedForUser.mockRejectedValueOnce(
      new BadRequestException('Invalid category'),
    );
    await expect(
      service.create({ title: 'T', content, category_ids: [999] } as never),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(journalsRepository.createJournal).not.toHaveBeenCalled();
    expect(journalsRepository.syncCategories).not.toHaveBeenCalled();
  });

  it('AC-5: create with an internal-only category by a non-admin propagates 403', async () => {
    const { service, journalsRepository, categoriesService } = build();
    categoriesService.assertCategoriesAllowedForUser.mockRejectedValueOnce(
      new ForbiddenException('Not authorized'),
    );
    await expect(
      service.create({ title: 'T', content, category_ids: [1] } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(journalsRepository.createJournal).not.toHaveBeenCalled();
  });

  it('AC-3: update with ids replaces the categories', async () => {
    const { service, journalsRepository } = build();
    await service.update(11, { category_ids: [5] } as never);
    expect(journalsRepository.syncCategories).toHaveBeenCalledTimes(1);
    expect(journalsRepository.syncCategories).toHaveBeenCalledWith(11, [5]);
  });

  it('AC-3: update without category_ids leaves categories untouched', async () => {
    const { service, journalsRepository, categoriesService } = build();
    await service.update(11, { title: 'New' } as never);
    expect(categoriesService.assertCategoriesAllowedForUser).not.toHaveBeenCalled();
    expect(journalsRepository.syncCategories).not.toHaveBeenCalled();
  });

  it.each([0, 3])(
    'AC-4: update omitting category_ids succeeds on a legacy journal with %i categories',
    async (count) => {
      const { service, journalsRepository } = build();
      journalsRepository.findFullById.mockResolvedValue({
        id: 11,
        slug: 'a',
        cover_image: null,
        categories: Array.from({ length: count }, (_, i) => ({ id: i + 1 })),
      });
      const result = await service.update(11, { is_active: true } as never);
      expect(result.categories).toHaveLength(count);
      expect(journalsRepository.updateForOwner).toHaveBeenCalledTimes(1);
      expect(journalsRepository.syncCategories).not.toHaveBeenCalled();
    },
  );
});
