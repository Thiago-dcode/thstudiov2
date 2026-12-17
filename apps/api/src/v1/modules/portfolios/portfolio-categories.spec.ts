vi.mock('src/common/utils/user-lock', () => ({
  ENTITY_CREATE_LOCK_TTL_MS: 1000,
  withUserLock: (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn(),
}));
vi.mock('src/common/utils/owned-ids.util', () => ({
  assertOwnedIds: vi.fn().mockResolvedValue(undefined),
  classifyOwnedIds: vi.fn(),
}));
vi.mock('@repo/backend-lib/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));
vi.mock('@repo/common-lib/utils/uuid', () => ({
  generateUUID: vi.fn(async () => 'uuid'),
}));

import { ForbiddenException } from '@nestjs/common';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { PortfolioService } from './portfolio.service';

const OWNER = 7;

const build = () => {
  const repository = {
    slugExists: vi.fn().mockResolvedValue(false),
    titleExists: vi.fn().mockResolvedValue(false),
    countHighlights: vi.fn().mockResolvedValue(0),
    create: vi.fn().mockResolvedValue({ id: 5, user_id: OWNER, slug: 'work', title: 'Work', is_active: true }),
    getOneCompact: vi.fn().mockResolvedValue({
      id: 5,
      user_id: OWNER,
      slug: 'work',
      is_highlight: false,
      is_active: true,
      thumbnail: null,
    }),
    updateById: vi.fn().mockResolvedValue({ id: 5 }),
  };
  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'user', {
    value: { id: OWNER, public_id: 'pub' },
    configurable: true,
  });
  const categoriesService = {
    assertCategoriesAllowedForUser: vi.fn().mockResolvedValue([]),
  };

  const service = new PortfolioService(
    repository as never,
    requestService,
    { enforceEntityLimit: vi.fn().mockResolvedValue(undefined) } as never,
    { emit: vi.fn() } as never,
    { deleteCached: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    {
      resolveLayoutConfig: vi.fn().mockResolvedValue({ layout: { id: 1 }, config: {} }),
      persistConfig: vi.fn().mockResolvedValue(undefined),
    } as never,
    {} as never,
    { recordFirstPortfolioPublished: vi.fn().mockResolvedValue(false) } as never,
    categoriesService as never,
  );

  return { service, repository, categoriesService };
};

describe('PortfolioService restricted category enforcement (AC-6)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('AC-6: create rejects non-admin assigning an is_internal_only category with 403 Forbidden before writing', async () => {
    const { service, repository, categoriesService } = build();
    categoriesService.assertCategoriesAllowedForUser.mockRejectedValueOnce(
      new ForbiddenException('You do not have permission to assign one or more selected categories.'),
    );

    await expect(
      service.create({
        title: 'Work',
        user_id: OWNER,
        categories: [99],
        media: [{ id: 1 }],
        collections: [],
      } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(categoriesService.assertCategoriesAllowedForUser).toHaveBeenCalledWith(
      [99],
      expect.objectContaining({ id: OWNER }),
    );
    expect(repository.create).not.toHaveBeenCalled();
  });

  it('AC-6: update rejects non-admin assigning an is_internal_only category with 403 Forbidden before writing', async () => {
    const { service, repository, categoriesService } = build();
    categoriesService.assertCategoriesAllowedForUser.mockRejectedValueOnce(
      new ForbiddenException('You do not have permission to assign one or more selected categories.'),
    );

    await expect(
      service.update(5, {
        title: 'Work',
        categories: [99],
        media: [{ id: 1 }],
        collections: [],
      } as never),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(categoriesService.assertCategoriesAllowedForUser).toHaveBeenCalledWith(
      [99],
      expect.objectContaining({ id: OWNER }),
    );
    expect(repository.updateById).not.toHaveBeenCalled();
  });
});
