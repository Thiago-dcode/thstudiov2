import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { JOB_GENERATE_MEDIA_METADATA } from '@repo/common-lib/constants/queues';
import { AiMediaProcessor } from '../ai-media.processor';
import { runHandler } from 'src/common/testing/message-job';

describe('AI metadata jobs and tombstones', () => {
  const logger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    critical: vi.fn(),
    success: vi.fn(),
  };
  const requestService = {
    log: vi.fn(() => logger),
    traceCarrier: vi.fn(() => ({ id: () => 'tombstone-ai-trace' })),
  };
  const boundary = {
    findOneByColumn: vi.fn(),
    findById: vi.fn(),
    findManyByIds: vi.fn(),
    categoryIdsByMediaId: vi.fn(),
    updateById: vi.fn(),
    restoreStatus: vi.fn(),
    reserveMetadataGeneration: vi.fn(),
  };
  const mediaService = {
    getAsset: vi.fn(),
    updateForUser: vi.fn(),
    attachCategoriesForUser: vi.fn(),
    upsertSeoTranslations: vi.fn(),
    invalidateSeoCache: vi.fn(),
  };
  const aiSeoService = { generateMediaMetadata: vi.fn() };
  const categoriesService = { findAllActive: vi.fn() };
  const queueNotification = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob');

  beforeEach(() => {
    vi.clearAllMocks();
    boundary.findOneByColumn.mockResolvedValue(null); // The DB's live-media read excludes tombstones.
    queueNotification.mockResolvedValue(undefined as never);
  });

  afterAll(() => vi.restoreAllMocks());

  it('AC-10: a queued metadata job skips before signing assets, calling the model, or persisting/notifying', async () => {
    const processor = new AiMediaProcessor(
      aiSeoService as never,
      { generateMediaMetadataAndNotify: vi.fn() } as never,
      mediaService as never,
      boundary as never,
      categoriesService as never,
      { markSeoStaleByMediaId: vi.fn() } as never,
      { markSeoStaleByMediaId: vi.fn() } as never,
      {} as never,
      requestService as never,
      { emit: vi.fn() } as never,
    );

    await expect(runHandler(processor, {
      name: JOB_GENERATE_MEDIA_METADATA,
      data: { media_id: 61, user_id: 7 },
    } as never)).resolves.toBeUndefined();

    expect(boundary.findOneByColumn).toHaveBeenCalledWith('id', 61);
    expect(mediaService.getAsset).not.toHaveBeenCalled();
    expect(categoriesService.findAllActive).not.toHaveBeenCalled();
    expect(aiSeoService.generateMediaMetadata).not.toHaveBeenCalled();
    expect(boundary.updateById).not.toHaveBeenCalled();
    expect(boundary.restoreStatus).not.toHaveBeenCalled();
    expect(boundary.reserveMetadataGeneration).not.toHaveBeenCalled();
    expect(mediaService.updateForUser).not.toHaveBeenCalled();
    expect(mediaService.attachCategoriesForUser).not.toHaveBeenCalled();
    expect(queueNotification).not.toHaveBeenCalled();
  });
});
