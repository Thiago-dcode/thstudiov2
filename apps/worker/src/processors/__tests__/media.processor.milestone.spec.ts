import { messageJob } from '../../__tests__/message-job';
import type { Mock } from 'vitest';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { FactoryCompressService } from '@repo/media-compute/services/compress-service';
import { UserLimits } from '@repo/common-lib/utils/user-limits';
import { MediaProcessor } from '../media.processor';
import { fakeMediaCompute } from './fake-media-compute';

/** AC-7, AC-11, AC-32: `first_artwork_uploaded` recorded by the worker when a media becomes COMPLETED. */
describe('MediaProcessor first_artwork_uploaded milestone', () => {
  const media = {
    id: 21,
    public_id: 'd5cda095-c43f-4df5-bbea-e0d292188c26',
    user_id: 2,
    media_type: 'GIF' as const,
    status: 'UPLOADING' as const,
    compression_level: 'HIGH' as const,
    url: 'users/u/media/m/jigglypuff-ball.gif',
  };

  let added: LogEntry[];
  beforeEach(() => {
    added = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void added.push(entry));
    vi.spyOn(UserLimits, 'storageSize').mockReturnValue(true);
    for (const name of [
      'createStorageRequestJob',
      'createComputeUserMetricsJob',
      'createUpdateProfileStatusJob',
      'createPurgeArtistEdgeCacheJob',
      'createOrUpdateUserNotificationJob',
    ] as const) {
      vi.spyOn(JobDispatcher, name).mockResolvedValue(undefined as never);
    }
  });
  afterEach(() => vi.restoreAllMocks());

  const build = (
    over: {
      type?: 'IMAGE' | 'VIDEO' | 'GIF';
      completedRow?: Record<string, unknown>;
      record?: Mock;
      count?: Mock;
    } = {},
  ) => {
    const row = { ...media, media_type: over.type ?? 'GIF' };
    const real = FactoryCompressService.create({ driver: 'sharp' });
    const compressService = {
      config: { driver: 'sharp' },
      getSizeCompressed: real.getSizeCompressed.bind(real),
    };
    const { compute: mediaCompute } = fakeMediaCompute({ sourceSize: 18_488_331 });
    const storageService = {
      write: vi.fn().mockResolvedValue(true),
      delete: vi.fn().mockResolvedValue(true),
      getUrl: vi.fn().mockResolvedValue('https://cdn.test/x'),
    };
    const aiService = {
      moderateContent: vi.fn().mockResolvedValue({ moderation: { is_allowed: true, severity: 0, reason: null } }),
    };
    const mediaRepository = {
      findOneByColumn: vi.fn().mockResolvedValue({ ...row, completed_at: null, blocked_at: null }),
      // The storage lock and usage sum, run straight through: the real ones need a database.
      withStorageLock: vi.fn(async (_userId: number, fn: () => Promise<unknown>) => fn()),
      sumStorageBytes: vi.fn().mockResolvedValue(0),
      updateById: vi.fn().mockResolvedValue({
        ...row,
        status: 'COMPLETED',
        completed_at: new Date(),
        blocked_at: null,
        ...over.completedRow,
      }),
      countCompletedByUser: over.count ?? vi.fn().mockResolvedValue(3),
    };
    const record = over.record ?? vi.fn().mockResolvedValue(true);
    const job = messageJob({
      id: 'j1',
      name: 'process-media',
      queueName: 'media',
      data: {
        media: row,
        generate_metadata: false,
        source: {
          original_key: 'originals/u/m/upload-1',
          media_path: `users/u/media/m/jigglypuff-ball.${({ IMAGE: 'webp', VIDEO: 'mp4', GIF: 'gif' } as const)[row.media_type]}`,
        },
      },
      opts: { attempts: 3 },
      attemptsMade: 0,
    });
    const logger = (() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })) as any;
    const processor = new MediaProcessor(
      job,
      storageService as any,
      compressService as any,
      aiService as any,
      mediaRepository as any,
      { findByUserId: vi.fn().mockResolvedValue({ storage_used_mb: 0 }) } as any,
      { findUserActivePlan: vi.fn().mockResolvedValue(null), findFreePlan: vi.fn().mockResolvedValue({ name: 'Free' }) } as any,
      logger,
      { record } as any,
      mediaCompute as any,
      () => ({ delete: vi.fn().mockResolvedValue(true) }) as any,
    );
    return { processor, mediaRepository, record };
  };

  const milestoneLines = () => added.filter((e) => e.channel === 'user-milestones');

  it('AC-7: a COMPLETED, unblocked media records first_artwork_uploaded with lowercase media_type and the user count', async () => {
    const { processor, record, mediaRepository } = build({ type: 'GIF' });

    await processor.processMedia();

    expect(mediaRepository.countCompletedByUser).toHaveBeenCalledWith(2);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledWith(2, 'first_artwork_uploaded', { media_type: 'gif', artwork_count: 3 });
  });

  it.each([
    ['IMAGE', 'image'],
    // VIDEO is not run end to end here: its pipeline (frame extraction, preview clip) needs far more
    // collaborators than the milestone does. The mapping is the same lowercase of `media_type`.
    ['GIF', 'gif'],
  ] as const)('AC-7: %s records media_type %s', async (type, expected) => {
    const { processor, record } = build({ type });
    await processor.processMedia();
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][2]).toMatchObject({ media_type: expected });
  });

  it('AC-7: the record happens BEFORE the CREATE_UPDATE_MEDIA notification is enqueued', async () => {
    const { processor, record } = build();

    await processor.processMedia();

    expect(JobDispatcher.createOrUpdateUserNotificationJob).toHaveBeenCalled();
    const recordedAt = record.mock.invocationCallOrder[0];
    const notifiedAt = (JobDispatcher.createOrUpdateUserNotificationJob as Mock).mock.invocationCallOrder[0];
    expect(recordedAt).toBeLessThan(notifiedAt);
  });

  it('AC-7: a blocked media (row comes back blocked) records nothing', async () => {
    const { processor, record, mediaRepository } = build({ completedRow: { blocked_at: new Date() } });
    await processor.processMedia().catch(() => undefined);
    expect(record).not.toHaveBeenCalled();
    expect(mediaRepository.countCompletedByUser).not.toHaveBeenCalled();
  });

  it('AC-7: a row that never reached COMPLETED records nothing', async () => {
    const { processor, record } = build({ completedRow: { status: 'FAILED', completed_at: null } });
    await processor.processMedia().catch(() => undefined);
    expect(record).not.toHaveBeenCalled();
  });

  it('AC-7: a media whose earlier attempt already COMPLETED records nothing (the job skips)', async () => {
    const { processor, record, mediaRepository } = build();
    mediaRepository.findOneByColumn.mockResolvedValue({ ...media, status: 'COMPLETED', completed_at: new Date(), blocked_at: null });
    await processor.processMedia();
    expect(record).not.toHaveBeenCalled();
  });

  it('AC-7: a later upload attempting to record again is a conflict: false, no info line', async () => {
    const { processor, record } = build({ record: vi.fn().mockResolvedValue(false) });
    await processor.processMedia();
    expect(record).toHaveBeenCalledTimes(1);
    expect(milestoneLines()).toHaveLength(0);
  });

  it('AC-32: an inserted row logs one info "Milestone recorded" with media_id and step media-completed', async () => {
    const { processor } = build();
    await processor.processMedia();
    const lines = milestoneLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'INFO',
      service: 'worker',
      channel: 'user-milestones',
      operation: 'milestone-record',
      message: 'Milestone recorded',
      extraInfo: { user_id: 2, milestone: 'first_artwork_uploaded', step: 'media-completed', media_id: 21 },
    });
  });

  it('AC-11/AC-32: a throwing record keeps the media COMPLETED, still notifies, and logs one warn without the message', async () => {
    const { processor, mediaRepository } = build({
      record: vi.fn().mockRejectedValue(new Error('relation "user_milestones" does not exist (victim@example.com)')),
    });

    await expect(processor.processMedia()).resolves.toBeUndefined();

    // One write only: the COMPLETED one. No FAILED revert from the outer catch.
    expect(mediaRepository.updateById).toHaveBeenCalledTimes(1);
    expect(mediaRepository.updateById.mock.calls[0][1]).toMatchObject({ status: 'COMPLETED' });
    expect(JobDispatcher.createOrUpdateUserNotificationJob).toHaveBeenCalled();
    expect(JobDispatcher.createPurgeArtistEdgeCacheJob).toHaveBeenCalled();

    const lines = milestoneLines();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'WARN',
      operation: 'milestone-record',
      message: 'Milestone record failed',
      extraInfo: { user_id: 2, milestone: 'first_artwork_uploaded', step: 'media-completed', media_id: 21, error_name: 'Error' },
    });
    const dumped = JSON.stringify(lines);
    expect(dumped).not.toContain('victim@example.com');
    expect(dumped).not.toContain('does not exist');
  });

  it('AC-11: a throwing count query behaves the same (media stays COMPLETED)', async () => {
    const { processor, mediaRepository, record } = build({ count: vi.fn().mockRejectedValue(new Error('db down')) });

    await expect(processor.processMedia()).resolves.toBeUndefined();

    expect(record).not.toHaveBeenCalled();
    expect(mediaRepository.updateById).toHaveBeenCalledTimes(1);
    expect(JobDispatcher.createOrUpdateUserNotificationJob).toHaveBeenCalled();
    expect(milestoneLines().map((l) => l.level)).toEqual(['WARN']);
  });
});
