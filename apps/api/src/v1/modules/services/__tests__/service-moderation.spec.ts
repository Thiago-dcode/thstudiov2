vi.mock('src/common/utils/user-lock', () => ({
  ENTITY_CREATE_LOCK_TTL_MS: 1000,
  withUserLock: (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn(),
}));
vi.mock('src/common/utils/owned-ids.util', () => ({
  assertOwnedIds: vi.fn().mockResolvedValue(undefined),
  classifyOwnedIds: vi.fn(),
}));
vi.mock('@repo/payments/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));
vi.mock('@repo/common-lib/utils/uuid', () => ({
  generateUUID: vi.fn(async () => 'uuid'),
}));

import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { ServiceService } from '../service.service';

const OWNER = 7;
const FAKE_FILE = { originalname: 'thumb.png', buffer: Buffer.from('img') } as never;

const build = () => {
  const repository = {
    slugExists: vi.fn().mockResolvedValue(false),
    titleExists: vi.fn().mockResolvedValue(false),
    countHighlights: vi.fn().mockResolvedValue(0),
    create: vi.fn().mockResolvedValue({ id: 88, user_id: OWNER, slug: 'portrait-session' }),
    getOneCompact: vi.fn().mockResolvedValue({
      id: 88,
      user_id: OWNER,
      slug: 'portrait-session',
      is_highlight: false,
      is_active: true,
      thumbnail: null,
    }),
    updateById: vi.fn().mockResolvedValue({ id: 88 }),
  };
  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'user', {
    value: { id: OWNER, public_id: 'pub-7' },
    configurable: true,
  });
  const helpers = {
    setAsset: vi.fn().mockImplementation(async ({ path }: { path: string }) => path),
    getAsset: vi.fn().mockImplementation(async (path: string) => `https://cdn.example.com/${path}`),
    deleteAsset: vi.fn().mockResolvedValue(undefined),
    deleteCached: vi.fn().mockResolvedValue(undefined),
    deleteManyCached: vi.fn().mockResolvedValue(undefined),
  };
  const aiModerationService = {
    moderateContent: vi.fn().mockResolvedValue({ moderation: { is_allowed: true, reason: null } }),
  };
  const service = new ServiceService(
    repository as never,
    requestService,
    { enforceEntityLimit: vi.fn().mockResolvedValue(undefined) } as never,
    helpers as never,
    aiModerationService as never,
    { emit: vi.fn() } as never,
  );
  return { service, aiModerationService };
};

describe('ServiceService moderation target (AC-5)', () => {
  beforeEach(() => {
    for (const method of ['log', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation(() => undefined);
    }
    vi.spyOn(JobDispatcher, 'createComputeUserMetricsJob').mockResolvedValue(undefined as never);
    vi.spyOn(JobDispatcher, 'createGenerateSingleEntityMetadataJob').mockResolvedValue(undefined as never);
  });

  afterEach(() => vi.restoreAllMocks());

  it('AC-5: create passes moderated_for "service_thumbnail_<slug>" to moderateContent', async () => {
    const { service, aiModerationService } = build();

    await service.create({
      title: 'Portrait Session',
      user_id: OWNER,
      thumbnail: FAKE_FILE,
    } as never);

    expect(aiModerationService.moderateContent).toHaveBeenCalledWith(
      expect.stringContaining('https://cdn.example.com/'),
      { user_id: OWNER, moderated_for: 'service_thumbnail_portrait-session' },
      expect.objectContaining({ service: 'api' }),
    );
  });

  it('AC-5: update passes moderated_for "service_thumbnail_<id>" to moderateContent', async () => {
    const { service, aiModerationService } = build();

    await service.update(88, {
      title: 'Portrait Session',
      thumbnail: FAKE_FILE,
    } as never);

    expect(aiModerationService.moderateContent).toHaveBeenCalledWith(
      expect.stringContaining('https://cdn.example.com/'),
      { user_id: OWNER, moderated_for: 'service_thumbnail_88' },
      expect.objectContaining({ service: 'api' }),
    );
  });
});
