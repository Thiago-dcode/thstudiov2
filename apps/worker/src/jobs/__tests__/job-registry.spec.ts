/**
 * Plan AC-51, AC-57 (and AC-11/AC-12/AC-14 of the base plan, now through the consumer): every job
 * runs its handler through the message service, end to end on the in-memory adapter, with the same
 * lifecycle lines, trace id and context as before.
 */
const messaging = vi.hoisted(() => ({ service: undefined as any }));
vi.mock('@repo/backend-lib/config/messaging', async () => (await import('../../__tests__/memory-messaging')).memoryMessagingModule(messaging));
const mockHandle = vi.hoisted(() => vi.fn());
vi.mock('../../processors/media.processor', () => ({ MediaProcessor: { handle: (job: unknown) => mockHandle(job) } }));
// process-media runs under the media's Postgres lock (`lockedPerMedia`); here the lock is always free.
vi.mock('@repo/database/repositories/media', () => ({
  MediaRepository: { instance: () => ({ withMediaLock: (_id: number, fn: () => Promise<unknown>) => fn() }) },
}));
const backup = vi.hoisted(() => vi.fn());
vi.mock('../../processors/backup.processor', () => ({ BackupProcessor: { handle: () => backup() } }));

import { logBuffer, type LogEntry } from '@repo/backend-lib/config/logging';
import { jobProducer } from '@repo/backend-lib/config/messaging';
import { JOB_DATABASE_BACKUP, JOB_FLUSH_LOGS, JOB_PROCESS_MEDIA, LOG_QUEUE, MEDIA_QUEUE } from '@repo/common-lib/constants/queues';
import { createMemoryMessaging, eventually, storedJob } from '../../__tests__/memory-messaging';
import { backupHandlers, logHandlers, mediaHandlers, thumbnailHandlers } from '../job-registry';
import { messageConsumers } from '../message-consumers';
import { backupQueue, logQueue, mediaQueue } from '../queues';

const TRACE = { id: 'REQ-UPLOAD' };

describe('job handlers through the consumer', () => {
  let added: LogEntry[];
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    messaging.service = createMemoryMessaging();
    mockHandle.mockReset();
    backup.mockReset();
    added = [];
    log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(logBuffer, 'add').mockImplementation((_logContext, entry) => void added.push(entry));
    messageConsumers.start();
  });
  afterEach(async () => {
    await messaging.service.consumer.close();
    log.mockRestore();
    vi.restoreAllMocks();
  });

  /** The consumer's lines, without the producer's "Job enqueued". */
  const lifecycle = () => added.filter((e) => e.message !== 'Job enqueued');

  const finished = (queue: string, id: string) =>
    eventually(() => ['completed', 'failed'].includes(storedJob(messaging.service, queue, id)?.state) && storedJob(messaging.service, queue, id));

  it('AC-51: the maps are exactly the planned jobs', () => {
    expect(Object.keys(mediaHandlers)).toEqual([JOB_PROCESS_MEDIA]);
    expect(Object.keys(thumbnailHandlers).sort()).toEqual(['delete-replaced-media-object', 'regenerate-media-thumbnail', 'set-video-thumbnail']);
    expect(Object.keys(backupHandlers)).toEqual([JOB_DATABASE_BACKUP]);
    expect(Object.keys(logHandlers)).toEqual([JOB_FLUSH_LOGS]);
  });

  it('AC-14/AC-57: process-media runs its handler; lifecycle lines carry the carrier id, the worker service and the job context', async () => {
    mockHandle.mockResolvedValue('ok');
    const job = await jobProducer().enqueue(mediaQueue, JOB_PROCESS_MEDIA, { media: { id: 1 } } as never, { attempts: 3, jobId: 'w1', trace: TRACE });
    await finished(MEDIA_QUEUE, job.id!);
    await eventually(() => lifecycle().length >= 2);
    const lines = lifecycle();

    expect(mockHandle).toHaveBeenCalledTimes(1);
    expect(mockHandle.mock.calls[0][0]).toMatchObject({ payload: { media: { id: 1 } }, attempt: 1, maxAttempts: 3, traceId: 'REQ-UPLOAD' });
    expect(lines.map((e) => e.message)).toEqual(['Job started', 'Job completed']);
    expect(lines[0]).toMatchObject({ service: 'worker', id: 'REQ-UPLOAD', channel: 'queue' });
    expect(lines[0].extraInfo).toMatchObject({ job_id: 'w1', job_name: JOB_PROCESS_MEDIA, queue: MEDIA_QUEUE, attempt: 1 });
    expect(lines[0].request).toMatchObject({ queue: MEDIA_QUEUE, job_name: JOB_PROCESS_MEDIA, job_id: 'w1', attempt: 1, max_attempts: 3 });
  });

  it("AC-43/AC-51: an unknown job name on a former registry queue throws the legacy runner's text and is retried", async () => {
    const job = await jobProducer().enqueue(mediaQueue, 'nope' as never, {} as never, { attempts: 2 });
    const stored = await finished(MEDIA_QUEUE, job.id!);
    expect(stored.state).toBe('failed');
    expect(stored.attemptsMade).toBe(2);
    expect(stored.failedReason).toBe(`Job name "nope" not recognized for queue "${MEDIA_QUEUE}"`);
  });

  it('AC-14: a job without a carrier logs with an empty id', async () => {
    mockHandle.mockResolvedValue(undefined);
    const job = await jobProducer().enqueue(mediaQueue, JOB_PROCESS_MEDIA, { media: { id: 1 } } as never);
    await finished(MEDIA_QUEUE, job.id!);
    await eventually(() => lifecycle().length >= 1);
    expect(lifecycle()[0].id).toBe('');
  });

  it('AC-14/AC-57: handler errors fail the job with one permanent-failure line and nothing is flushed', async () => {
    const flush = vi.spyOn(logBuffer, 'flush');
    mockHandle.mockRejectedValue(new Error('ffmpeg exploded'));
    const job = await jobProducer().enqueue(mediaQueue, JOB_PROCESS_MEDIA, { media: { id: 1 } } as never, { attempts: 1, trace: TRACE });
    const stored = await finished(MEDIA_QUEUE, job.id!);
    expect(stored.failedReason).toBe('ffmpeg exploded');
    await eventually(() => added.some((e) => e.message === 'Job failed permanently'));
    expect(added.filter((e) => e.message === 'Job failed permanently')).toHaveLength(1);
    expect(flush).not.toHaveBeenCalled();
  });

  it('AC-41/AC-51: the backup handler returns the backup result as the job result', async () => {
    backup.mockResolvedValue({ status: 'done', file: 'db.sql.gz' });
    const job = await jobProducer().enqueue(backupQueue, JOB_DATABASE_BACKUP, {});
    const stored = await finished(backupQueue.name, job.id!);
    expect(stored.state).toBe('completed');
    expect(stored.returnvalue).toEqual({ status: 'done', file: 'db.sql.gz' });
  });

  it('AC-11/AC-57: the scheduled flush runs the real buffer flush once and writes no lifecycle lines', async () => {
    const flush = vi.spyOn(logBuffer, 'flush').mockResolvedValue(undefined);
    const job = await jobProducer().enqueue(logQueue, JOB_FLUSH_LOGS, {}, { attempts: 1 });
    await finished(LOG_QUEUE, job.id!);
    expect(flush).toHaveBeenCalledTimes(1);
    expect(added.filter((e) => /^Job (started|completed)/.test(e.message))).toEqual([]);
  });

  it('AC-57: the flush handler itself is the buffer flush', async () => {
    const flush = vi.spyOn(logBuffer, 'flush').mockResolvedValue(undefined);
    await (logHandlers[JOB_FLUSH_LOGS] as () => Promise<unknown>)();
    expect(flush).toHaveBeenCalledTimes(1);
  });

});
