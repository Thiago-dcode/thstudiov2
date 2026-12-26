// `users.service` builds a Stripe client at import time; CI has no key to build it with.
vi.mock('@repo/payments/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));

import { BadRequestException } from '@nestjs/common';
import { writeFile } from 'node:fs/promises';
import { MediaModerationException } from 'src/common/exceptions/media-moderation-exception';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { UserService } from '../users.service';

const USER = { id: 3, public_id: '22222222-2222-4222-8222-222222222222' };
const UPLOAD = '33333333-3333-4333-8333-333333333333';

const build = (moderation: { is_allowed: boolean; reason?: string }) => {
  const optimized = Buffer.from('webp-bytes');
  const helpers = {
    optimizeImageFile: vi.fn(({ outputPath }: { outputPath: string }) => writeFile(outputPath, optimized)),
    writeAssetFile: vi.fn(async (_file: string, path: string) => path),
  };
  const aiService = { moderateContent: vi.fn().mockResolvedValue({ moderation }) };
  const tempUploads = { downloadToFile: vi.fn().mockResolvedValue(undefined) };
  const service = new UserService(
    {} as never, // userRepository
    {} as never, // eventEmitter
    {} as never, // mailService
    helpers as never,
    consoleRequestService(), // requestService
    {} as never, // notifyNewUserMail
    aiService as never,
    {} as never, // profileStatusService
    {} as never, // userSessionsService
    tempUploads as never,
  );
  const store = (kind: 'avatar' | 'banner' = 'avatar') =>
    (service as unknown as {
      storeProfileImage: (args: unknown) => Promise<string>;
    }).storeProfileImage({ user: USER, uploadId: UPLOAD, kind, nameParts: ['Paula'], targetSizeMb: 0.3 });
  return { store, helpers, aiService, optimized };
};

describe('UserService.storeProfileImage', () => {
  it('AC-5: moderates the re-encoded avatar bytes inline with moderated_for "user_avatar", then stores them', async () => {
    const { store, helpers, aiService, optimized } = build({ is_allowed: true });

    const path = await store('avatar');

    expect(aiService.moderateContent).toHaveBeenCalledWith(
      `data:image/webp;base64,${optimized.toString('base64')}`,
      { user_id: USER.id, moderated_for: 'user_avatar' },
      expect.objectContaining({ service: 'api' }),
    );
    expect(helpers.writeAssetFile).toHaveBeenCalledWith(expect.stringMatching(/profile\.webp$/), path);
    expect(path).toMatch(new RegExp(`^users/${USER.public_id}/.+avatar.+\.webp$`));
  });

  it('AC-5: moderates banner bytes inline with moderated_for "user_banner"', async () => {
    const { store, aiService, optimized } = build({ is_allowed: true });

    await store('banner');

    expect(aiService.moderateContent).toHaveBeenCalledWith(
      `data:image/webp;base64,${optimized.toString('base64')}`,
      { user_id: USER.id, moderated_for: 'user_banner' },
      expect.objectContaining({ service: 'api' }),
    );
  });

  it('stores nothing when moderation rejects the image', async () => {
    const { store, helpers } = build({ is_allowed: false, reason: 'nsfw' });

    await expect(store()).rejects.toBeInstanceOf(MediaModerationException);
    expect(helpers.writeAssetFile).not.toHaveBeenCalled();
  });

  it('stores nothing when moderation itself fails', async () => {
    const { store, helpers, aiService } = build({ is_allowed: true });
    aiService.moderateContent.mockRejectedValue(new Error('400 Unable to download content'));

    await expect(store()).rejects.toThrow('Unable to download content');
    expect(helpers.writeAssetFile).not.toHaveBeenCalled();
  });

  it('rejects bytes that do not decode as an image', async () => {
    const { store, helpers, aiService } = build({ is_allowed: true });
    helpers.optimizeImageFile.mockRejectedValue(new Error('Input buffer contains unsupported image format'));

    await expect(store()).rejects.toBeInstanceOf(BadRequestException);
    expect(aiService.moderateContent).not.toHaveBeenCalled();
  });
});
