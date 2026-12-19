import { messageJob } from '../../__tests__/message-job';
import type { Mock } from 'vitest';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { StorageService } from '@repo/backend-lib/services/storage-service';
import { MediaProcessor } from '../media.processor';
import { fakeMediaCompute } from './fake-media-compute';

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
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  success: vi.fn(),
  critical: vi.fn(),
};

const notification = vi.spyOn(JobDispatcher, 'createOrUpdateUserNotificationJob');
const storageRequest = vi.spyOn(JobDispatcher, 'createStorageRequestJob');
const metrics = vi.spyOn(JobDispatcher, 'createComputeUserMetricsJob');
const profile = vi.spyOn(JobDispatcher, 'createUpdateProfileStatusJob');
const purge = vi.spyOn(JobDispatcher, 'createPurgeArtistEdgeCacheJob');

const build = (repository: Record<string, Mock>, storageOverrides: Record<string, unknown> = {}) => {
  const storage = {
    exists: vi.fn().mockResolvedValue(true),
    write: vi.fn().mockResolvedValue(true),
    delete: vi.fn().mockResolvedValue(true),
    getUrl: vi.fn().mockResolvedValue('https://cdn.invalid/media'),
    ...storageOverrides,
  };
  const { compute: mediaCompute, image, video } = fakeMediaCompute();
  const privateStorage = { delete: vi.fn().mockResolvedValue(true) };
  const processor = new MediaProcessor(
    messageJob({
      data: {
        media: ownerMedia,
        generate_metadata: false,
        source: {
          original_key: 'originals/owner/media-public-63/upload-1',
          media_path: 'users/owner/media/media-public-63/photo.webp',
        },
      },
      name: 'process-media',
      opts: { attempts: 1 },
      attemptsMade: 0,
    }),
    storage as unknown as StorageService,
    {} as never,
    { moderateContent: vi.fn() } as never,
    repository as never,
    {} as never,
    {} as never,
    () => log,
    { record: vi.fn() } as never,
    mediaCompute as never,
    () => privateStorage as never,
  );
  return { processor, storage, privateStorage, mediaCompute, image, video };
};

describe('worker media jobs and tombstones', () => {
  beforeEach(() => {
    for (const fn of Object.values(log)) fn.mockReset();
    for (const spy of [notification, storageRequest, metrics, profile, purge]) {
      spy.mockReset().mockResolvedValue(undefined as never);
    }
  });

  afterAll(() => vi.restoreAllMocks());

  it('AC-10: a tombstoned upload job is skipped before storage reads, writes, DB commits, or notification', async () => {
    const repository = {
      findOneByColumn: vi.fn().mockResolvedValue(null), // The media read is live-row scoped.
      updateById: vi.fn(),
    };
    const { processor, storage, mediaCompute } = build(repository);

    await processor.processMedia();

    expect(repository.findOneByColumn).toHaveBeenCalledWith('id', ownerMedia.id);
    expect(mediaCompute.withImage).not.toHaveBeenCalled();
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
      findOneByColumn: vi.fn()
        .mockResolvedValueOnce(liveRow)
        .mockResolvedValueOnce(null), // Tombstone wins before the conditional row update.
      updateById: vi.fn(),
    };
    const { processor, storage, image } = build(repository);

    await processor.regenerateThumbnail();

    expect(repository.findOneByColumn).toHaveBeenCalledTimes(2);
    expect(image.makeThumbnail).toHaveBeenCalledTimes(1);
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
      findOneByColumn: vi.fn().mockResolvedValue(null),
      updateById: vi.fn(),
    };
    const { processor, storage, mediaCompute } = build(repository);
    (processor as unknown as { job: { payload: unknown; name: string } }).job.payload = {
      media_id: ownerMedia.id,
      thumbnail_time_seconds: 4,
    };
    (processor as unknown as { job: { payload: unknown; name: string } }).job.name = 'set-video-thumbnail';

    await processor.setVideoThumbnail();

    expect(repository.findOneByColumn).toHaveBeenCalledWith('id', ownerMedia.id);
    expect(mediaCompute.withVideo).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
    expect(repository.updateById).not.toHaveBeenCalled();
    expect(notification).not.toHaveBeenCalled();
    expect(metrics).not.toHaveBeenCalled();
  });
});
