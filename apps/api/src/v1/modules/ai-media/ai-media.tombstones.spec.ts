import { QueueHelper } from '@repo/backend-lib/utils';
import { JOB_GENERATE_MEDIA_METADATA } from '@repo/common-lib/constants/queues';
import { AiMediaProcessor } from './ai-media.processor';

describe('AI metadata jobs and tombstones', () => {
  const logger = {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    critical: jest.fn(),
    success: jest.fn(),
  };
  const requestService = {
    log: jest.fn(() => logger),
    traceCarrier: jest.fn(() => ({ id: () => 'tombstone-ai-trace' })),
  };
  const boundary = {
    findOneByColumn: jest.fn(),
    findById: jest.fn(),
    findManyByIds: jest.fn(),
    categoryIdsByMediaId: jest.fn(),
    updateById: jest.fn(),
    restoreStatus: jest.fn(),
    reserveMetadataGeneration: jest.fn(),
  };
  const mediaService = {
    getAsset: jest.fn(),
    updateForUser: jest.fn(),
    attachCategoriesForUser: jest.fn(),
    upsertSeoTranslations: jest.fn(),
    invalidateSeoCache: jest.fn(),
  };
  const aiService = { generateMediaMetadata: jest.fn() };
  const categoriesService = { findAllActive: jest.fn() };
  const queueNotification = jest.spyOn(QueueHelper, 'createOrUpdateUserNotificationJob');

  beforeEach(() => {
    jest.clearAllMocks();
    boundary.findOneByColumn.mockResolvedValue(null); // The DB's live-media read excludes tombstones.
    queueNotification.mockResolvedValue(undefined as never);
  });

  afterAll(() => jest.restoreAllMocks());

  it('AC-10: a queued metadata job skips before signing assets, calling the model, or persisting/notifying', async () => {
    const processor = new AiMediaProcessor(
      aiService as never,
      { generateMediaMetadataAndNotify: jest.fn() } as never,
      mediaService as never,
      boundary as never,
      categoriesService as never,
      { markSeoStaleByMediaId: jest.fn() } as never,
      { markSeoStaleByMediaId: jest.fn() } as never,
      {} as never,
      requestService as never,
      { emit: jest.fn() } as never,
    );

    await expect(processor.process({
      name: JOB_GENERATE_MEDIA_METADATA,
      data: { media_id: 61, user_id: 7 },
    } as never)).resolves.toBeUndefined();

    expect(boundary.findOneByColumn).toHaveBeenCalledWith('id', 61);
    expect(mediaService.getAsset).not.toHaveBeenCalled();
    expect(categoriesService.findAllActive).not.toHaveBeenCalled();
    expect(aiService.generateMediaMetadata).not.toHaveBeenCalled();
    expect(boundary.updateById).not.toHaveBeenCalled();
    expect(boundary.restoreStatus).not.toHaveBeenCalled();
    expect(boundary.reserveMetadataGeneration).not.toHaveBeenCalled();
    expect(mediaService.updateForUser).not.toHaveBeenCalled();
    expect(mediaService.attachCategoriesForUser).not.toHaveBeenCalled();
    expect(queueNotification).not.toHaveBeenCalled();
  });
});
