import { QueueHelper } from '@repo/backend-lib/utils';
import { StorageService } from '@repo/backend-lib/services/storage-service';
import { MediaProcessor } from './media.processor';

const ownerMedia = {
  id: 63,
  public_id: 'media-public-63',
  user_id: 7,
  media_type: 'IMAGE' as const,
  status: 'UPLOADING' as const,
  compression_level: 'HIGH' as const,
  url: 'users/owner/media/media-public-63/source.jpg',
};

const log = {
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  success: jest.fn(),
  critical: jest.fn(),
};

const notification = jest.spyOn(QueueHelper, 'createOrUpdateUserNotificationJob');
const storageRequest = jest.spyOn(QueueHelper, 'createStorageRequestJob');
const metrics = jest.spyOn(QueueHelper, 'createComputeUserMetricsJob');
const profile = jest.spyOn(QueueHelper, 'createUpdateProfileStatusJob');
const purge = jest.spyOn(QueueHelper, 'createPurgeArtistEdgeCacheJob');

const build = (repository: Record<string, jest.Mock>, storageOverrides: Record<string, unknown> = {}) => {
  const storage = {
    getBuffer: jest.fn().mockResolvedValue(Buffer.from('original')),
    exists: jest.fn().mockResolvedValue(true),
    write: jest.fn().mockResolvedValue(true),
    delete: jest.fn().mockResolvedValue(true),
    getUrl: jest.fn().mockResolvedValue('https://cdn.invalid/media'),
    ...storageOverrides,
  };
  const compress = {
    optimizeImageToWebp: jest.fn().mockResolvedValue({
      filename: 'thumb.webp',
      size: 2048,
      buffer: Buffer.from('thumbnail'),
      reencoded: true,
    }),
  };
  const processor = new MediaProcessor(
    {
      data: { media: ownerMedia, generate_metadata: false },
      name: 'process-media',
      opts: { attempts: 1 },
      attemptsMade: 0,
    } as never,
    storage as unknown as StorageService,
    compress as never,
    { moderateContent: jest.fn() } as never,
    repository as never,
    {} as never,
    {} as never,
    () => log,
    { record: jest.fn() } as never,
  );
  return { processor, storage, compress };
};

describe('worker media jobs and tombstones', () => {
  beforeEach(() => {
    for (const fn of Object.values(log)) fn.mockReset();
    for (const spy of [notification, storageRequest, metrics, profile, purge]) {
      spy.mockReset().mockResolvedValue(undefined as never);
    }
  });

  afterAll(() => jest.restoreAllMocks());

  it('AC-10: a tombstoned upload job is skipped before storage reads, writes, DB commits, or notification', async () => {
    const repository = {
      findOneByColumn: jest.fn().mockResolvedValue(null), // The media read is live-row scoped.
      updateById: jest.fn(),
    };
    const { processor, storage } = build(repository);

    await processor.processMedia();

    expect(repository.findOneByColumn).toHaveBeenCalledWith('id', ownerMedia.id);
    expect(storage.getBuffer).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
    expect(storage.delete).not.toHaveBeenCalled();
    expect(repository.updateById).not.toHaveBeenCalled();
    expect(notification).not.toHaveBeenCalled();
    expect(storageRequest).not.toHaveBeenCalled();
    expect(metrics).not.toHaveBeenCalled();
    expect(profile).not.toHaveBeenCalled();
    expect(purge).not.toHaveBeenCalled();
  });

  it('AC-10: an active thumbnail regeneration that becomes tombstoned discards its temporary asset and never commits or republishes', async () => {
    const liveRow = {
      ...ownerMedia,
      status: 'COMPLETED',
      completed_at: new Date('2026-12-01T00:00:00.000Z'),
      blocked_at: null,
      thumbnail: 'users/owner/media/media-public-63/old-thumb.webp',
      thumbnail_bytes: 100,
      previews: null,
    };
    const repository = {
      findOneByColumn: jest.fn()
        .mockResolvedValueOnce(liveRow)
        .mockResolvedValueOnce(null), // Tombstone wins before the conditional row update.
      updateById: jest.fn(),
    };
    const { processor, storage } = build(repository);

    await processor.regenerateThumbnail();

    expect(repository.findOneByColumn).toHaveBeenCalledTimes(2);
    expect(storage.write).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledTimes(1);
    expect(storage.delete).toHaveBeenCalledWith(expect.stringMatching(/old-thumb-[0-9a-f]{8}\.webp$/));
    expect(repository.updateById).not.toHaveBeenCalled();
    expect(notification).not.toHaveBeenCalled();
    expect(storageRequest).not.toHaveBeenCalled();
    expect(metrics).not.toHaveBeenCalled();
    expect(purge).not.toHaveBeenCalled();
  });

  it('AC-10: a queued video-cover job for a tombstone skips before reading or rewriting assets', async () => {
    const repository = {
      findOneByColumn: jest.fn().mockResolvedValue(null),
      updateById: jest.fn(),
    };
    const { processor, storage } = build(repository);
    (processor as unknown as { job: { data: unknown; name: string } }).job.data = {
      media_id: ownerMedia.id,
      thumbnail_time_seconds: 4,
    };
    (processor as unknown as { job: { data: unknown; name: string } }).job.name = 'set-video-thumbnail';

    await processor.setVideoThumbnail();

    expect(repository.findOneByColumn).toHaveBeenCalledWith('id', ownerMedia.id);
    expect(storage.getBuffer).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
    expect(repository.updateById).not.toHaveBeenCalled();
    expect(notification).not.toHaveBeenCalled();
    expect(metrics).not.toHaveBeenCalled();
  });
});
