vi.mock('src/common/utils/cron-lock', () => ({
  CRON_LOCK_TTL: { hourly: 3600, daily: 86400 },
  runCronExclusive: async (_name: string, _ttl: number, job: () => Promise<void>) => {
    await job();
    return true;
  },
}));
// The task gets fakes for these; stubbing keeps their import graph (Stripe, DB) out.
vi.mock('../media.repository', () => ({ MediaRepository: class {} }));
vi.mock('../media.service', () => ({ MediaService: class {} }));

import fs from 'node:fs';
import path from 'node:path';
import {
  JOB_GENERATE_MEDIA_METADATA,
  JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY,
  JOB_PROCESS_MEDIA,
  JOB_REGENERATE_MEDIA_THUMBNAIL,
  JOB_SET_VIDEO_THUMBNAIL,
  JOB_UPDATE_MEDIA,
} from '@repo/common-lib/constants/queues';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import {
  aiMediaQueue,
  mediaQueue,
  mediaThumbnailQueue,
  mediaUpdateQueue,
  mediaVideoQueue,
} from '@repo/messaging/queues';
import type { ConsumerHandle, QueueDefinition } from '@repo/messaging/services/message-service';
import type { RequestService } from 'src/common/services/request.service';
import { createMemoryMessaging, eventually, storedJob } from 'src/common/testing/memory-messaging';
import { MediaCleanupTask } from '../media-cleanup.task';

/**
 * Plan AC-30: both cleanup crons decide "is a job still working on this media" through the real
 * in-memory `QueueInspector` on the queue handles. Live = waiting, delayed or active; completed and
 * failed never block. The task opens and closes no queues of its own.
 */
type AnyQueue = QueueDefinition<any>;

describe('MediaCleanupTask on the in-memory QueueInspector', () => {
  let service: ReturnType<typeof createMemoryMessaging>;
  let handles: ConsumerHandle[];
  let release: () => void;
  let hanging: Promise<void>;

  const enqueue = (queue: AnyQueue, name: string, payload: unknown, options: Record<string, unknown> = {}) =>
    (service.producer.enqueue as (...args: unknown[]) => Promise<{ id: string | null }>)(queue, name, payload, options);

  /** Runs every job of `queue`: `hang` names stay active, `fail` names fail, others complete. */
  const consume = (queue: AnyQueue, names: string[], { hang = [] as string[], fail = [] as string[] } = {}) => {
    const handlers = Object.fromEntries(
      names.map((name) => [
        name,
        async () => {
          if (hang.includes(name)) await hanging;
          if (fail.includes(name)) throw new Error('worker failed');
          return 'ok';
        },
      ]),
    );
    const handle = service.consumer.consume(queue, handlers as never, { lifecycleLogs: false });
    handles.push(handle);
    return handle;
  };
  const stateOf = (queue: AnyQueue, id: string) => storedJob(service, queue.name, id)?.state;
  const logger = () => ({ info: vi.fn(), success: vi.fn(), error: vi.fn(), critical: vi.fn(), warn: vi.fn() });

  beforeEach(() => {
    service = createMemoryMessaging();
    handles = [];
    hanging = new Promise<void>((resolve) => (release = resolve));
  });
  afterEach(async () => {
    release();
    await Promise.all(handles.map((handle) => handle.close()));
    await service.consumer.close();
    await service.producer.close();
    vi.restoreAllMocks();
  });

  it('AC-30: stale cron keeps media with a waiting / delayed / active job under a MEDIA_JOB_IDS id, deletes those whose job completed or failed, or that have none', async () => {
    // 1: waiting upload job; 7: waiting video job (no consumer on those queues)
    await enqueue(mediaQueue, JOB_PROCESS_MEDIA, { media: { id: 1 } }, { jobId: 'process-media-1' });
    await enqueue(mediaVideoQueue, JOB_PROCESS_MEDIA, { media: { id: 7 } }, { jobId: 'process-media-7' });
    // 2: delayed update job
    await enqueue(mediaUpdateQueue, JOB_UPDATE_MEDIA, { media_id: 2 }, { jobId: 'update-media-2', delayMs: 60 * 60_000 });
    // 3: active thumbnail job
    await enqueue(mediaThumbnailQueue, JOB_REGENERATE_MEDIA_THUMBNAIL, { media_id: 3 }, { jobId: 'regenerate-media-thumbnail-3' });
    consume(mediaThumbnailQueue, [JOB_REGENERATE_MEDIA_THUMBNAIL], { hang: [JOB_REGENERATE_MEDIA_THUMBNAIL] });
    // 4: completed AI job; 5: failed AI job
    await enqueue(aiMediaQueue, JOB_GENERATE_MEDIA_METADATA, { media_id: 4 }, { jobId: 'generate-media-metadata-4' });
    await enqueue(aiMediaQueue, JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY, { media_id: 5 }, { jobId: 'generate-media-metadata-and-notify-5' });
    consume(aiMediaQueue, [JOB_GENERATE_MEDIA_METADATA, JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY], {
      fail: [JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY],
    });
    await eventually(
      () =>
        stateOf(mediaThumbnailQueue, 'regenerate-media-thumbnail-3') === 'active' &&
        stateOf(aiMediaQueue, 'generate-media-metadata-4') === 'completed' &&
        stateOf(aiMediaQueue, 'generate-media-metadata-and-notify-5') === 'failed',
    );
    expect(stateOf(mediaUpdateQueue, 'update-media-2')).toBe('delayed');

    const deleteCalls: number[] = [];
    const media = [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id, user_id: 9, public_id: `m-${id}` }));
    const closeSpy = vi.spyOn(service.inspector, 'close');
    const task = new MediaCleanupTask(
      { findStaleProcessing: async () => media } as never,
      { deleteStaleProcessing: async (m: { id: number }) => (deleteCalls.push(m.id), true) } as never,
      { log: logger } as unknown as RequestService,
      service.inspector,
    );

    await task.handleStaleMediaCleanup();

    expect(deleteCalls).toEqual([4, 5, 6]);
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('AC-30: nightly cron skips media with a live payload-keyed job (media_id or media.id) or a live deterministic job; completed jobs do not block', async () => {
    // 11: waiting cover job with a random id, keyed by payload media_id
    await enqueue(mediaThumbnailQueue, JOB_SET_VIDEO_THUMBNAIL, { media_id: 11 }, { jobId: 'cover-random-a' });
    // 12: delayed upload job with a random id, keyed by payload media.id
    await enqueue(mediaQueue, JOB_PROCESS_MEDIA, { media: { id: 12 } }, { jobId: 'random-upload-b', delayMs: 60 * 60_000 });
    // 13: completed AI job with a random id (settled: must not block)
    await enqueue(aiMediaQueue, JOB_GENERATE_MEDIA_METADATA, { media_id: 13 }, { jobId: 'random-ai-c' });
    consume(aiMediaQueue, [JOB_GENERATE_MEDIA_METADATA]);
    // 14: active deterministic update job
    await enqueue(mediaUpdateQueue, JOB_UPDATE_MEDIA, { media_id: 14 }, { jobId: 'update-media-14' });
    consume(mediaUpdateQueue, [JOB_UPDATE_MEDIA], { hang: [JOB_UPDATE_MEDIA] });
    await eventually(
      () => stateOf(aiMediaQueue, 'random-ai-c') === 'completed' && stateOf(mediaUpdateQueue, 'update-media-14') === 'active',
    );

    const candidates = [11, 12, 13, 14, 15].map((id) => ({ id, user_id: 9, public_id: `m-${id}`, user_public_id: 'owner', delete_tries: 0 }));
    const repository = {
      findDueDeletionCandidates: vi.fn().mockResolvedValue(candidates),
      touchDeleteLastAttemptAt: vi.fn().mockResolvedValue(true),
    };
    const mediaService = { hardDeleteTombstone: vi.fn().mockResolvedValue('deleted') };
    const log = logger();
    const listJobs = vi.spyOn(service.inspector, 'listJobs');
    const closeSpy = vi.spyOn(service.inspector, 'close');
    const task = new MediaCleanupTask(
      repository as never,
      mediaService as never,
      { log: () => log } as unknown as RequestService,
      service.inspector,
    );

    await task.handleMediaDeleteCleanup();

    expect(mediaService.hardDeleteTombstone.mock.calls.map(([m]) => m.id)).toEqual([13, 15]);
    expect(repository.touchDeleteLastAttemptAt.mock.calls.map(([id]) => id).sort()).toEqual([11, 12, 14]);
    expect(log.success).toHaveBeenCalledWith(
      'Media delete cleanup batch completed',
      expect.objectContaining({ batch_count: 5, deleted_count: 2, skipped_count: 3 }),
    );

    // The payload scan asks for live states with payloads, on every media queue handle.
    const scanned = listJobs.mock.calls.map(([queue]) => queue.name).sort();
    expect(scanned).toEqual(
      [mediaQueue, mediaVideoQueue, mediaUpdateQueue, aiMediaQueue, mediaThumbnailQueue].map((q) => q.name).sort(),
    );
    for (const [, states, options] of listJobs.mock.calls) {
      expect([...[states].flat()].sort()).toEqual(['active', 'delayed', 'waiting']);
      expect(options).toMatchObject({ withPayload: true });
    }
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('AC-30: a failed payload-keyed job does not block the nightly delete', async () => {
    await enqueue(mediaThumbnailQueue, JOB_SET_VIDEO_THUMBNAIL, { media_id: 21 }, { jobId: 'cover-random-f' });
    consume(mediaThumbnailQueue, [JOB_SET_VIDEO_THUMBNAIL], { fail: [JOB_SET_VIDEO_THUMBNAIL] });
    await eventually(() => stateOf(mediaThumbnailQueue, 'cover-random-f') === 'failed');

    const mediaService = { hardDeleteTombstone: vi.fn().mockResolvedValue('deleted') };
    const task = new MediaCleanupTask(
      {
        findDueDeletionCandidates: vi.fn().mockResolvedValue([{ id: 21, user_id: 9, public_id: 'm-21', user_public_id: 'o', delete_tries: 0 }]),
        touchDeleteLastAttemptAt: vi.fn(),
      } as never,
      mediaService as never,
      { log: logger } as unknown as RequestService,
      service.inspector,
    );

    await task.handleMediaDeleteCleanup();
    expect(mediaService.hardDeleteTombstone).toHaveBeenCalledTimes(1);
  });

  it('AC-30: JobDispatcher.createQueue is gone and the task source opens/closes no queues', () => {
    expect((JobDispatcher as unknown as Record<string, unknown>).createQueue).toBeUndefined();
    const source = fs.readFileSync(path.resolve(__dirname, '../media-cleanup.task.ts'), 'utf8');
    expect(source).not.toMatch(/createQueue|\.close\(\)|from ['"]bullmq['"]|finally\s*\{/);
    expect(source).toMatch(/@Inject\(QUEUE_INSPECTOR\)/);
  });
});
