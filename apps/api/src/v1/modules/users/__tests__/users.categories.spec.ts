vi.mock('@repo/payments/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));
vi.mock('@repo/messaging/job-dispatcher', async () => ({
  ...(await vi.importActual<any>('@repo/messaging/job-dispatcher')),
  JobDispatcher: {
    createGenerateSingleEntityMetadataJob: vi.fn(),
    createOrUpdateEmailPreferenceJob: vi.fn(),
  },
}));
vi.mock('src/common/utils/user-lock', () => ({
  withUserLock: vi.fn(async (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn()),
}));

import { ForbiddenException } from '@nestjs/common';
import { UserService } from '../users.service';

describe('UserService.update restricted category enforcement (AC-6)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('AC-6: rejects non-admin assigning an is_internal_only category on PATCH /v1/users/:id with 403 Forbidden before writing', async () => {
    const current = {
      id: 5,
      username: 'artist5',
      name: 'Ana',
      surname: 'Lopez',
      profession: 'Photographer',
      short_biography: null,
      avatar: null,
      banner: null,
      username_reset_count: 0,
      next_username_reset: null,
    };
    const userRepository = {
      findById: vi.fn().mockResolvedValue(current),
      updateById: vi.fn(),
    };
    const categoriesService = {
      assertCategoriesAllowedForUser: vi
        .fn()
        .mockRejectedValueOnce(
          new ForbiddenException('You do not have permission to assign one or more selected categories.'),
        ),
    };
    const authUser = { id: 5, role_id: 2 };
    const logService = { error: vi.fn(), info: vi.fn(), warn: vi.fn() };

    const service = new UserService(
      userRepository as never,
      { emit: vi.fn() } as never,
      {} as never,
      { deleteManyCached: vi.fn(), cacheRemember: vi.fn() } as never,
      { user: authUser, log: () => logService, traceCarrier: () => ({ service: 'api' }) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      categoriesService as never,
    );

    await expect(service.update(5, { categories: [1, 99] } as never)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    expect(categoriesService.assertCategoriesAllowedForUser).toHaveBeenCalledWith(
      [1, 99],
      authUser,
    );
    expect(userRepository.updateById).not.toHaveBeenCalled();
  });
});
