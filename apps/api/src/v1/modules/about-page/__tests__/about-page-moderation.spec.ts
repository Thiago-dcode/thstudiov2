vi.mock('@repo/common-lib/utils/uuid', () => ({
  generateUUID: vi.fn(async () => 'uuid-1'),
}));

import { consoleRequestService } from 'src/common/testing/console-logger';
import { AboutPageService } from '../about-page.service';

const OWNER = 7;
const FAKE_PHOTO = { originalname: 'photo.png', buffer: Buffer.from('img') } as never;

const build = () => {
  const repository = {
    create: vi.fn().mockResolvedValue({ id: 33, user_id: OWNER }),
    getOneById: vi.fn().mockResolvedValue({ id: 33, user_id: OWNER, photo: null }),
    updateAndGet: vi.fn().mockResolvedValue({ id: 33, user_id: OWNER }),
  };
  const helpers = {
    setAsset: vi.fn().mockImplementation(async ({ path }: { path: string }) => path),
    getAsset: vi.fn().mockImplementation(async (path: string) => `https://cdn.example.com/${path}`),
    deleteAsset: vi.fn().mockResolvedValue(undefined),
  };
  const aiModerationService = {
    moderateContent: vi.fn().mockResolvedValue({ moderation: { is_allowed: true, reason: null } }),
  };
  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'user', {
    value: { id: OWNER, public_id: 'pub-7' },
    configurable: true,
  });
  const service = new AboutPageService(
    repository as never,
    helpers as never,
    aiModerationService as never,
    requestService,
    { emit: vi.fn() } as never,
  );
  return { service, aiModerationService };
};

describe('AboutPageService moderation target (AC-5)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('AC-5: create passes moderated_for "about_page_photo" to moderateContent', async () => {
    const { service, aiModerationService } = build();

    await service.create({ description: 'Hello', photo: FAKE_PHOTO } as never);

    expect(aiModerationService.moderateContent).toHaveBeenCalledWith(
      'https://cdn.example.com/users/pub-7/about_page/uuid-1.webp',
      { user_id: OWNER, moderated_for: 'about_page_photo' },
      expect.objectContaining({ service: 'api' }),
    );
  });

  it('AC-5: update passes moderated_for "about_page_photo_<id>" to moderateContent', async () => {
    const { service, aiModerationService } = build();

    await service.update(33, { description: 'Updated', photo: FAKE_PHOTO } as never);

    expect(aiModerationService.moderateContent).toHaveBeenCalledWith(
      'https://cdn.example.com/users/pub-7/about_page/uuid-1.webp',
      { user_id: OWNER, moderated_for: 'about_page_photo_33' },
      expect.objectContaining({ service: 'api' }),
    );
  });
});
