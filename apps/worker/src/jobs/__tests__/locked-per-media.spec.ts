/**
 * Plan AC-10, AC-11 (wrapper side), AC-12, AC-35, AC-51: every media job runs under its media's
 * Postgres lock, wrapped once in `jobs/`, on the driver-neutral `MessageJob`. The repository is the boundary (the real lock is proven against
 * Postgres in packages/database client-advisory-lock.live.test.ts).
 */
const lock = vi.hoisted(() => ({
  withMediaLock: vi.fn(async (_id: number, fn: () => Promise<unknown>) => await fn()),
}));
vi.mock('@repo/database/repositories/media', () => ({
  MediaRepository: { instance: () => lock },
}));
const mockHandle = vi.hoisted(() => vi.fn());
vi.mock('../../processors/media.processor', () => ({ MediaProcessor: { handle: (job: unknown) => mockHandle(job) } }));
vi.mock('../../processors/backup.processor', () => ({ BackupProcessor: { handle: vi.fn() } }));

import { logBuffer, type LogEntry } from '@repo/backend-lib/config/logging';
import { DeferJobError } from '@repo/backend-lib/services/message-service';
import { AdvisoryLockBusyError } from '@repo/database/exceptions';
import {
  JOB_DELETE_REPLACED_MEDIA_OBJECT,
  JOB_PROCESS_MEDIA,
  JOB_REGENERATE_MEDIA_THUMBNAIL,
  JOB_SET_VIDEO_THUMBNAIL,
  MEDIA_QUEUE,
  MEDIA_THUMBNAIL_QUEUE,
  MEDIA_VIDEO_QUEUE,
} from '@repo/common-lib/constants/queues';
import { lockedPerMedia, MEDIA_LOCK_DEFER_BASE_MS, MEDIA_LOCK_DEFER_JITTER_MS } from '../locked-per-media';
import { mediaHandlers, thumbnailHandlers as registryThumbnailHandlers } from '../job-registry';

/** A process-media `MessageJob` (attempt 1 of 3, trace TRACE-1). */
const mediaJob = (over: { queue?: string; payload?: unknown } = {}): any => ({
  id: 'b1',
  queue: over.queue ?? MEDIA_QUEUE,
  name: JOB_PROCESS_MEDIA,
  payload: 'payload' in over ? over.payload : { media: { id: 42 } },
  attempt: 1,
  maxAttempts: 3,
  isFinalAttempt: false,
  traceId: 'TRACE-1',
  enqueuedAt: 0,
  signal: undefined,
  updateProgress: vi.fn(),
});

const messageJob = (name: string, payload: unknown, over: Record<string, unknown> = {}): any => ({
  id: 'm1',
  queue: MEDIA_THUMBNAIL_QUEUE,
  name,
  payload,
  attempt: 1,
  maxAttempts: 6,
  isFinalAttempt: false,
  traceId: 'TRACE-2',
  enqueuedAt: 0,
  signal: undefined,
  updateProgress: vi.fn(),
  ...over,
});

const processMedia = (job: unknown) => (mediaHandlers[JOB_PROCESS_MEDIA] as (job: unknown) => Promise<unknown>)(job);
const thumbnailHandlers = () => registryThumbnailHandlers as unknown as Record<string, (job: any) => Promise<unknown>>;

let added: LogEntry[];
beforeEach(() => {
  lock.withMediaLock.mockReset().mockImplementation(async (_id: number, fn: () => Promise<unknown>) => await fn());
  mockHandle.mockReset().mockResolvedValue('handled');
  added = [];
  vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void added.push(entry));
});
afterEach(() => vi.restoreAllMocks());

const level = (e: LogEntry) => String(e.level).toLowerCase();

describe('lock taken with the right id (AC-10)', () => {
  it.each([MEDIA_QUEUE, MEDIA_VIDEO_QUEUE])('AC-10: %s process-media runs inside withMediaLock(payload.media.id)', async (queue) => {
    let insideLock = false;
    lock.withMediaLock.mockImplementation(async (_id, fn) => {
      insideLock = true;
      try {
        return await fn();
      } finally {
        insideLock = false;
      }
    });
    mockHandle.mockImplementation(async () => {
      expect(insideLock).toBe(true);
      return 'ok';
    });

    const job = mediaJob({ queue });
    await expect(processMedia(job)).resolves.toBe('ok');

    expect(lock.withMediaLock).toHaveBeenCalledTimes(1);
    expect(lock.withMediaLock.mock.calls[0][0]).toBe(42);
    expect(mockHandle).toHaveBeenCalledTimes(1);
    expect(mockHandle.mock.calls[0][0]).toBe(job);
  });

  it.each([JOB_REGENERATE_MEDIA_THUMBNAIL, JOB_SET_VIDEO_THUMBNAIL, JOB_DELETE_REPLACED_MEDIA_OBJECT])(
    'AC-10/AC-52: thumbnail job %s runs inside withMediaLock(payload.media_id) and the processor gets the MessageJob itself',
    async (name) => {
      let insideLock = false;
      lock.withMediaLock.mockImplementation(async (_id, fn) => {
        insideLock = true;
        try {
          return await fn();
        } finally {
          insideLock = false;
        }
      });
      mockHandle.mockImplementation(async () => {
        expect(insideLock).toBe(true);
      });
      const handlers = thumbnailHandlers();

      const job = messageJob(name, { media_id: 77, seq: 3 });
      await handlers[name](job);

      expect(lock.withMediaLock).toHaveBeenCalledTimes(1);
      expect(lock.withMediaLock.mock.calls[0][0]).toBe(77);
      expect(mockHandle.mock.calls[0][0]).toBe(job);
    },
  );
});

describe('busy lock (AC-11, AC-35)', () => {
  it('AC-11/AC-35: busy -> DeferJobError with delay in [15000, 20000), handler not called, one info line', async () => {
    lock.withMediaLock.mockRejectedValue(new AdvisoryLockBusyError(7002, 42));

    const error = await processMedia(mediaJob()).catch((e) => e);

    expect(error).toBeInstanceOf(DeferJobError);
    expect(error.delayMs).toBeGreaterThanOrEqual(15_000);
    expect(error.delayMs).toBeLessThan(20_000);
    expect(mockHandle).not.toHaveBeenCalled();

    expect(added).toHaveLength(1);
    const [line] = added;
    expect(line.message).toBe('Media job deferred: media is locked');
    expect(level(line)).toBe('info');
    expect(line.channel).toBe('media');
    expect(line.operation).toBe('media-lock');
    expect(line.extraInfo).toMatchObject({ media_id: 42, job_name: JOB_PROCESS_MEDIA, delay_ms: error.delayMs, step: 'acquire-lock' });
    expect(line.id).toBe('TRACE-1');
  });

  it('AC-11: the delay spans base + jitter (Math.random 0 -> 15000, ~1 -> 19999)', async () => {
    expect(MEDIA_LOCK_DEFER_BASE_MS).toBe(15_000);
    expect(MEDIA_LOCK_DEFER_JITTER_MS).toBe(5_000);
    lock.withMediaLock.mockRejectedValue(new AdvisoryLockBusyError(7002, 42));

    vi.spyOn(Math, 'random').mockReturnValue(0);
    expect((await processMedia(mediaJob()).catch((e) => e)).delayMs).toBe(15_000);
    vi.spyOn(Math, 'random').mockReturnValue(0.99999999);
    const high = (await processMedia(mediaJob()).catch((e) => e)).delayMs;
    expect(high).toBeLessThan(20_000);
    expect(high).toBeGreaterThanOrEqual(19_999);
  });

  it('AC-35: a busy thumbnail job also defers with one info line and no warn/error', async () => {
    lock.withMediaLock.mockRejectedValue(new AdvisoryLockBusyError(7002, 77));
    const handlers = thumbnailHandlers();

    const error = await handlers[JOB_SET_VIDEO_THUMBNAIL](messageJob(JOB_SET_VIDEO_THUMBNAIL, { media_id: 77, seq: 1 })).catch((e) => e);

    expect(error).toBeInstanceOf(DeferJobError);
    expect(added.map((e) => e.message)).toEqual(['Media job deferred: media is locked']);
    expect(added.some((e) => ['warn', 'error', 'critical'].includes(level(e)))).toBe(false);
    expect(added[0].extraInfo).toMatchObject({ media_id: 77, job_name: JOB_SET_VIDEO_THUMBNAIL, step: 'acquire-lock' });
    expect(added[0].id).toBe('TRACE-2');
  });
});

describe('invalid media id (AC-12)', () => {
  it.each([
    ['missing', {}],
    ['zero', { media: { id: 0 } }],
    ['negative', { media: { id: -3 } }],
    ['string', { media: { id: '42' } }],
    ['fraction', { media: { id: 4.5 } }],
  ])('AC-12: process-media with a %s id runs the handler unlocked and writes one warn line', async (_label, data) => {
    await expect(processMedia(mediaJob({ payload: data }))).resolves.toBe('handled');

    expect(lock.withMediaLock).not.toHaveBeenCalled();
    expect(mockHandle).toHaveBeenCalledTimes(1);
    expect(added).toHaveLength(1);
    expect(added[0].message).toBe('Media job has no media id; running unlocked');
    expect(level(added[0])).toBe('warn');
    expect(added[0].channel).toBe('media');
    expect(added[0].operation).toBe('media-lock');
    expect(added[0].extraInfo).toMatchObject({ job_name: JOB_PROCESS_MEDIA, step: 'resolve-media-id' });
  });

  it('AC-12: a thumbnail job without media_id runs unlocked with one warn line', async () => {
    const handlers = thumbnailHandlers();
    await handlers[JOB_REGENERATE_MEDIA_THUMBNAIL](messageJob(JOB_REGENERATE_MEDIA_THUMBNAIL, {}));
    expect(lock.withMediaLock).not.toHaveBeenCalled();
    expect(mockHandle).toHaveBeenCalledTimes(1);
    expect(added.map((e) => e.message)).toEqual(['Media job has no media id; running unlocked']);
  });
});

describe('errors (AC-10)', () => {
  it('AC-10: a handler error passes through unchanged and is not turned into a deferral', async () => {
    const failure = new Error('ffmpeg exploded');
    mockHandle.mockRejectedValue(failure);
    await expect(processMedia(mediaJob())).rejects.toBe(failure);
    expect(added).toEqual([]);
  });

  it('AC-10: a lock error other than busy passes through', async () => {
    const failure = new Error('pool exhausted');
    lock.withMediaLock.mockRejectedValue(failure);
    await expect(processMedia(mediaJob())).rejects.toBe(failure);
  });

  it('AC-10/AC-51: lockedPerMedia(mediaIdOf, handler) reads the id with mediaIdOf and returns the handler result', async () => {
    const wrapped = lockedPerMedia(
      (job: any) => job.payload.mid,
      async (job: any) => `done-${job.payload.mid}`,
    );
    expect(lockedPerMedia.length).toBe(2);
    await expect(wrapped(messageJob('custom', { mid: 5 }))).resolves.toBe('done-5');
    expect(lock.withMediaLock.mock.calls[0][0]).toBe(5);
  });

  it('AC-12: the unlocked-run warning carries the job trace id and context', async () => {
    await processMedia(mediaJob({ payload: {} }));
    expect(added[0].id).toBe('TRACE-1');
  });
});

describe('only this media lock defers (fix round 1)', () => {
  it.each([
    ['the storage namespace, same key', 7001, 42],
    ['an unknown namespace, same key', 9999, 42],
    ['the media namespace, another media id', 7002, 43],
  ])('a busy lock from %s is rethrown unchanged, not deferred, and writes no deferral line', async (_label, namespace, key) => {
    const foreign = new AdvisoryLockBusyError(namespace, key);
    lock.withMediaLock.mockRejectedValue(foreign);

    const error = await processMedia(mediaJob()).catch((e) => e);

    expect(error).toBe(foreign);
    expect(error).not.toBeInstanceOf(DeferJobError);
    expect(added.some((e) => e.message === 'Media job deferred: media is locked')).toBe(false);
  });

  it('a busy lock thrown by the handler itself (inside our own lock) for another media is rethrown, not deferred', async () => {
    const inner = new AdvisoryLockBusyError(7002, 999);
    mockHandle.mockRejectedValue(inner);

    await expect(processMedia(mediaJob())).rejects.toBe(inner);
    expect(added).toEqual([]);
  });

  it('a thumbnail job: only namespace 7002 + its own media_id defers', async () => {
    const handlers = thumbnailHandlers();
    lock.withMediaLock.mockRejectedValueOnce(new AdvisoryLockBusyError(7001, 77));
    const job = () => messageJob(JOB_SET_VIDEO_THUMBNAIL, { media_id: 77, seq: 1 });
    await expect(handlers[JOB_SET_VIDEO_THUMBNAIL](job())).rejects.toBeInstanceOf(AdvisoryLockBusyError);

    lock.withMediaLock.mockRejectedValueOnce(new AdvisoryLockBusyError(7002, 77));
    await expect(handlers[JOB_SET_VIDEO_THUMBNAIL](job())).rejects.toBeInstanceOf(DeferJobError);
    expect(added.map((e) => e.message)).toEqual(['Media job deferred: media is locked']);
  });
});
