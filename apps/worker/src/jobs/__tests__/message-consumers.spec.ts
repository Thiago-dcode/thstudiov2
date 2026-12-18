/**
 * Plan AC-50 (and AC-30 of the base plan): the worker consumes all five queues through
 * `jobConsumer().consume`, in order, with the planned options; `jobs/` adds only `unknownJobs`.
 */
const consume = vi.hoisted(() => vi.fn(() => ({ queue: 'q', isRunning: () => true, close: async () => undefined, ping: async () => undefined })));
vi.mock('@repo/backend-lib/config/messaging', () => ({
  jobConsumer: () => ({ consume }),
  closeMessaging: vi.fn(),
}));
vi.mock('@repo/database/repositories/media', () => ({
  MediaRepository: { instance: () => ({ withMediaLock: (_id: number, fn: () => Promise<unknown>) => fn() }) },
}));
vi.mock('../../processors/media.processor', () => ({ MediaProcessor: { handle: vi.fn() } }));
vi.mock('../../processors/backup.processor', () => ({ BackupProcessor: { handle: vi.fn() } }));

import {
  BACKUP_QUEUE,
  JOB_SET_VIDEO_THUMBNAIL,
  LOG_QUEUE,
  MEDIA_QUEUE,
  MEDIA_THUMBNAIL_QUEUE,
  MEDIA_VIDEO_QUEUE,
} from '@repo/common-lib/constants/queues';
import { mediaThumbnailQueue as backendThumbnailQueue } from '@repo/backend-lib/utils/media-thumbnail-queue';
import { MEDIA_JOB_LOCK_MS } from '../../core/queue/concurrency';
import { backupHandlers, logHandlers, mediaHandlers, thumbnailHandlers } from '../job-registry';
import { messageConsumers } from '../message-consumers';
import { backupQueue, logQueue, mediaQueue, mediaThumbnailQueue, mediaVideoQueue } from '../queues';

type Call = [{ name: string }, unknown, any];
const ENV = ['MEDIA_IMAGE_CONCURRENCY', 'MEDIA_VIDEO_CONCURRENCY', 'MEDIA_THUMBNAIL_CONCURRENCY'] as const;

describe('messageConsumers (AC-50)', () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    consume.mockClear();
    for (const name of ENV) delete process.env[name];
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => log.mockRestore());

  it('AC-49/AC-50: queues lists the five definitions in start order; the thumbnail queue is the backend-lib one', () => {
    expect(messageConsumers.queues).toEqual([mediaQueue, mediaVideoQueue, backupQueue, logQueue, mediaThumbnailQueue]);
    expect(messageConsumers.queues.map((q) => q.name)).toEqual([MEDIA_QUEUE, MEDIA_VIDEO_QUEUE, BACKUP_QUEUE, LOG_QUEUE, MEDIA_THUMBNAIL_QUEUE]);
    expect(mediaThumbnailQueue).toBe(backendThumbnailQueue);
  });

  it('AC-50: start() consumes exactly five times, in order, with the right handlers, and returns the five handles', () => {
    const handles = messageConsumers.start();
    expect(handles).toHaveLength(5);
    const calls = consume.mock.calls as unknown as Call[];
    expect(calls.map(([queue]) => queue)).toEqual(messageConsumers.queues);
    expect(calls.map(([, handlers]) => handlers)).toEqual([mediaHandlers, mediaHandlers, backupHandlers, logHandlers, thumbnailHandlers]);
  });

  it('AC-50: the option table (concurrency defaults, 10-min lock, lifecycleLogs, unknownJobs)', () => {
    messageConsumers.start();
    const options = (consume.mock.calls as unknown as Call[]).map(([, , o]) => o);
    expect(options.map((o) => o.concurrency)).toEqual([4, 1, 1, 1, 2]);
    for (const o of options) {
      expect(o.lockDurationMs).toBe(MEDIA_JOB_LOCK_MS);
      expect(o.stalledIntervalMs).toBe(MEDIA_JOB_LOCK_MS);
      expect(typeof o.trace).toBe('function');
    }
    expect(MEDIA_JOB_LOCK_MS).toBe(10 * 60 * 1000);
    expect(options.map((o) => o.lifecycleLogs)).toEqual([true, true, true, false, true]);
    expect(options.map((o) => o.unknownJobs)).toEqual(['retry', 'retry', 'retry', 'retry', undefined]);
  });

  it('AC-50: concurrency follows the env, and each queue prints its console line', () => {
    process.env.MEDIA_IMAGE_CONCURRENCY = '6';
    process.env.MEDIA_VIDEO_CONCURRENCY = '2';
    process.env.MEDIA_THUMBNAIL_CONCURRENCY = '3';
    messageConsumers.start();
    expect((consume.mock.calls as unknown as Call[]).map(([, , o]) => o.concurrency)).toEqual([6, 2, 1, 1, 3]);
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      `[worker] queue ${MEDIA_QUEUE}: concurrency 6`,
      `[worker] queue ${MEDIA_VIDEO_QUEUE}: concurrency 2`,
      `[worker] queue ${BACKUP_QUEUE}: concurrency 1`,
      `[worker] queue ${LOG_QUEUE}: concurrency 1`,
      `[worker] queue ${MEDIA_THUMBNAIL_QUEUE}: concurrency 3`,
    ]);
  });

  it("AC-50/AC-52: the trace option resolves to a carrier with service 'worker', the job's trace id and context", () => {
    messageConsumers.start();
    const options = (consume.mock.calls as unknown as Call[])[4]![2];
    const carrier = options.trace({
      id: 'm9',
      queue: MEDIA_THUMBNAIL_QUEUE,
      name: JOB_SET_VIDEO_THUMBNAIL,
      payload: { media_id: 1, seq: 2 },
      attempt: 2,
      maxAttempts: 6,
      isFinalAttempt: false,
      traceId: 'REQ-COVER',
      enqueuedAt: 0,
      signal: undefined,
      updateProgress: vi.fn(),
    });
    const resolve = (v: unknown) => (typeof v === 'function' ? (v as () => unknown)() : v);
    expect(resolve(carrier.service)).toBe('worker');
    expect(resolve(carrier.id)).toBe('REQ-COVER');
    expect(resolve(carrier.globalContext)).toMatchObject({ queue: MEDIA_THUMBNAIL_QUEUE, job_name: JOB_SET_VIDEO_THUMBNAIL, job_id: 'm9', attempt: 2, max_attempts: 6 });
  });
});
