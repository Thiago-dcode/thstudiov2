/**
 * Plan AC-16..AC-18 and AC-52/AC-57: worker log lines from a driver-neutral `MessageJob`, with the
 * same trace id and job context as before. Lifecycle lines run through the real consumer on the
 * in-memory adapter (no BullMQ).
 */
const messaging = vi.hoisted(() => ({ service: undefined as any }));
vi.mock('@repo/messaging/config/messaging', async () => (await import('../../../__tests__/memory-messaging')).memoryMessagingModule(messaging));
const mockHandle = vi.hoisted(() => (vi.fn()));
vi.mock('../../../processors/media.processor', async () => ({
  ...(await vi.importActual<any>('../../../processors/media.processor')),
  MediaProcessor: { handle: (job: unknown) => mockHandle(job) },
}));
// process-media runs under the media's Postgres lock (`lockedPerMedia`); here the lock is always free.
vi.mock('@repo/database/repositories/media', () => ({
  MediaRepository: { instance: () => ({ withMediaLock: (_id: number, fn: () => Promise<unknown>) => fn() }) },
}));
vi.mock('../../../processors/backup.processor', () => ({ BackupProcessor: { handle: vi.fn().mockResolvedValue({ status: 'done' }) } }));

import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { jobProducer } from '@repo/messaging/config/messaging';
import { enqueueJob, logPermanentJobFailure, readJobTrace } from '@repo/messaging/utils';
import { JOB_FLUSH_LOGS, JOB_PROCESS_MEDIA, LOG_QUEUE, MEDIA_QUEUE } from '@repo/common-lib/constants/queues';
import { createMemoryMessaging, eventually, storedJob } from '../../../__tests__/memory-messaging';
import { messageJob, type QueuedJobFake } from '../../../__tests__/message-job';
import { messageConsumers } from '../../../jobs/message-consumers';
import { logQueue, mediaQueue } from '../../../jobs/queues';
import { workerLogger, workerTraceCarrier } from '../worker-logger';

const SECRET_DATA = { password: 'p4ss-secret', token: 'tok-secret', email: 'victim@example.com', media_id: 1, media: { id: 1 } };

/** A process-media `MessageJob`: attempt 1 of 3, trace REQ-1. */
const fakeJob = (over: QueuedJobFake = {}): any =>
  messageJob({
    id: 'w1',
    name: JOB_PROCESS_MEDIA,
    queueName: MEDIA_QUEUE,
    attemptsMade: 0,
    opts: { attempts: 3, telemetry: { metadata: JSON.stringify({ v: 1, id: 'REQ-1' }) } },
    data: SECRET_DATA,
    ...over,
  });

const noTraceJob = () => fakeJob({ opts: { attempts: 1 } });

/** The job context every line of `fakeJob()` carries as `request`. */
const CONTEXT = { queue: MEDIA_QUEUE, job_name: JOB_PROCESS_MEDIA, job_id: 'w1', attempt: 1, max_attempts: 3 };

const TRACE = { id: 'REQ-1' };

/** The queued job as stored after its last attempt, which `logPermanentJobFailure` reads its context from. */
const rawFailedJob = (over: Record<string, unknown>): any => ({
  id: 'w1',
  name: JOB_PROCESS_MEDIA,
  queueName: MEDIA_QUEUE,
  opts: { attempts: 3, telemetry: { metadata: JSON.stringify({ v: 1, id: 'REQ-1' }) } },
  data: SECRET_DATA,
  stacktrace: [],
  ...over,
});

describe('worker logging', () => {
  let added: LogEntry[];
  beforeEach(() => {
    mockHandle.mockReset();
    added = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_logContext, entry) => void added.push(entry));
  });
  afterEach(() => vi.restoreAllMocks());

  describe('workerLogger (AC-16)', () => {
    it('AC-16: writes service worker, the channel and operation, the trace id and the job context as request', () => {
      const job = fakeJob();
      workerLogger('media', job, { operation: 'create' }).info('x', { media_id: 1 });

      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({
        service: 'worker',
        channel: 'media',
        operation: 'create',
        id: 'REQ-1',
        level: 'INFO',
        message: 'x',
        extraInfo: { media_id: 1 },
      });
      expect(job.payload).toBe(SECRET_DATA);
      expect(added[0].request).toEqual(CONTEXT);
    });

    it('AC-16: no value of the payload appears anywhere in the line, even when the line logs around it', () => {
      workerLogger('media', fakeJob(), { operation: 'create' }).error('failed', { media_id: 1 });
      const dumped = JSON.stringify(added);
      for (const secret of ['p4ss-secret', 'tok-secret', 'victim@example.com']) expect(dumped).not.toContain(secret);
      expect(Object.keys(added[0].request as object).sort()).toEqual(['attempt', 'job_id', 'job_name', 'max_attempts', 'queue']);
    });

    it('AC-16: without a job the line has no request key and id ""', () => {
      workerLogger('media').info('x');
      expect(added[0]).toMatchObject({ service: 'worker', channel: 'media', id: '', operation: null });
      expect(added[0]).not.toHaveProperty('request');
      workerLogger('media', null, { operation: 'create' }).info('y');
      expect(added[1]).not.toHaveProperty('request');
      expect(added[1]).toMatchObject({ operation: 'create', id: '' });
    });

    it('AC-16: a job without a trace keeps id "" but still has its request', () => {
      workerLogger('media', noTraceJob()).info('x');
      expect(added[0].id).toBe('');
      expect(added[0].request).toMatchObject({ job_id: 'w1' });
    });

    it('AC-16: a call-site operation overrides the logger default; the channel stays', () => {
      workerLogger('media', fakeJob(), { operation: 'create' }).info('x', { operation: 'other' });
      expect(added[0]).toMatchObject({ channel: 'media', operation: 'other' });
    });

    it('AC-16: each job has its own context: two loggers built for two jobs do not swap', () => {
      const a = workerLogger('media', fakeJob({ id: 'A' }));
      const b = workerLogger('media', fakeJob({ id: 'B', attemptsMade: 2, opts: { attempts: 5, telemetry: { metadata: JSON.stringify({ v: 1, id: 'REQ-B' }) } } }));
      a.info('a');
      b.info('b');
      a.info('a2');
      expect(added.map((e) => [e.id, (e.request as { job_id: string }).job_id])).toEqual([
        ['REQ-1', 'A'],
        ['REQ-B', 'B'],
        ['REQ-1', 'A'],
      ]);
      expect(added[1].request).toMatchObject({ attempt: 3, max_attempts: 5 });
    });

    it('AC-16: the context is read per line, from the job (a later attempt shows its own number)', () => {
      const job = fakeJob();
      const log = workerLogger('media', job);
      log.info('first');
      job.attempt = 2;
      log.info('second');
      expect(added.map((e) => (e.request as { attempt: number }).attempt)).toEqual([1, 2]);
    });
  });

  describe('consumer lifecycle lines (AC-17, AC-57)', () => {
    let log: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      messaging.service = createMemoryMessaging();
      log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      messageConsumers.start();
    });
    afterEach(async () => {
      await messaging.service.consumer.close();
      log.mockRestore();
    });

    const consumerLines = () => added.filter((e) => e.message !== 'Job enqueued');
    const settled = (queue: string, id: string) =>
      eventually(() => ['completed', 'failed'].includes(storedJob(messaging.service, queue, id)?.state));

    it('AC-17: Job started/completed are worker, queue, job, the carrier id and request = the job context', async () => {
      mockHandle.mockResolvedValue('ok');
      const job = await jobProducer().enqueue(mediaQueue, JOB_PROCESS_MEDIA, SECRET_DATA as never, { attempts: 3, jobId: 'w1', trace: TRACE });
      await settled(MEDIA_QUEUE, job.id!);
      await eventually(() => consumerLines().length >= 2);

      expect(consumerLines().map((e) => e.message)).toEqual(['Job started', 'Job completed']);
      for (const entry of consumerLines()) {
        expect(entry).toMatchObject({ service: 'worker', channel: 'queue', operation: 'job', id: 'REQ-1' });
        expect(entry.request).toEqual(CONTEXT);
        expect(entry.extraInfo).toMatchObject({ queue: MEDIA_QUEUE, job_name: JOB_PROCESS_MEDIA, job_id: 'w1', attempt: 1 });
        expect(JSON.stringify(entry)).not.toMatch(/p4ss-secret|tok-secret|victim@example/);
      }
    });

    it('AC-17: a retried attempt writes the "will retry" warning with the running attempt in request', async () => {
      mockHandle.mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('ok');
      const job = await jobProducer().enqueue(mediaQueue, JOB_PROCESS_MEDIA, SECRET_DATA as never, { attempts: 3, jobId: 'w1', trace: TRACE });
      await settled(MEDIA_QUEUE, job.id!);
      const warning = added.find((e) => e.message === 'Job attempt failed');
      expect(warning).toMatchObject({ level: 'WARN', service: 'worker', channel: 'queue', operation: 'job', id: 'REQ-1' });
      expect(warning?.request).toMatchObject({ attempt: 1, max_attempts: 3 });
      expect(warning?.extraInfo).toMatchObject({ attempt: 1, will_retry: true });
      expect(consumerLines().filter((e) => e.message === 'Job started').map((e) => (e.request as { attempt: number }).attempt)).toEqual([1, 2]);
    });

    it('AC-17: the LOG_QUEUE flush job still writes no lifecycle line', async () => {
      vi.spyOn(logBuffer, 'flush').mockResolvedValue(undefined);
      const job = await jobProducer().enqueue(logQueue, JOB_FLUSH_LOGS, {}, { attempts: 1 });
      await settled(LOG_QUEUE, job.id!);
      expect(consumerLines()).toEqual([]);
    });

    it('AC-18/AC-57: a line written while the job runs shows the running attempt, on every attempt', async () => {
      const attempts: number[] = [];
      mockHandle.mockImplementation(async (job: any) => {
        attempts.push(job.attempt);
        workerLogger('media', job, { operation: 'create' }).info('inside the handler');
        if (job.attempt < 3) throw new Error('again');
      });
      const job = await jobProducer().enqueue(mediaQueue, JOB_PROCESS_MEDIA, SECRET_DATA as never, { attempts: 3, jobId: 'w1', trace: TRACE });
      await settled(MEDIA_QUEUE, job.id!);
      expect(attempts).toEqual([1, 2, 3]);
      const inside = added.filter((e) => e.message === 'inside the handler');
      expect(inside.map((e) => (e.request as { attempt: number }).attempt)).toEqual([1, 2, 3]);
      for (const line of inside) expect(line).toMatchObject({ service: 'worker', id: 'REQ-1', request: { max_attempts: 3 } });
    });

    it('AC-18/AC-57: after the last attempt, one permanent-failure line: worker, failed-job, the trace id, attempt = max_attempts', async () => {
      mockHandle.mockRejectedValue(new Error('boom'));
      const job = await jobProducer().enqueue(mediaQueue, JOB_PROCESS_MEDIA, SECRET_DATA as never, { attempts: 3, jobId: 'w1', trace: TRACE });
      await settled(MEDIA_QUEUE, job.id!);
      await eventually(() => added.some((e) => e.message === 'Job failed permanently'));
      const failed = added.filter((e) => e.message === 'Job failed permanently');
      expect(failed).toHaveLength(1);
      expect(failed[0]).toMatchObject({ service: 'worker', channel: 'failed-job', id: 'REQ-1', level: 'ERROR' });
      expect(failed[0].request).toMatchObject({ job_id: 'w1', job_name: JOB_PROCESS_MEDIA, attempt: 3, max_attempts: 3 });
      expect(JSON.stringify(failed[0])).not.toMatch(/p4ss-secret|tok-secret|victim@example/);
    });
  });

  describe('workerTraceCarrier (AC-18)', () => {
    it('AC-18: has exactly service, id and globalContext', () => {
      const carrier = workerTraceCarrier(fakeJob());
      expect(Object.keys(carrier).sort()).toEqual(['globalContext', 'id', 'service']);
      expect(carrier.service).toBe('worker');
      expect(carrier.id).toBe('REQ-1');
      expect(carrier).not.toHaveProperty('defaultOptions');
      expect(carrier).not.toHaveProperty('callback');
      expect(carrier).not.toHaveProperty('format');
    });

    it('AC-18: its globalContext is the job context and never holds the payload', () => {
      const job = fakeJob();
      const context = workerTraceCarrier(job).globalContext?.({} as never);
      expect(context).toEqual(CONTEXT);
      expect(JSON.stringify(context)).not.toMatch(/p4ss-secret|tok-secret|victim@example/);
    });

    it('AC-18: there is no globalContext without a job', () => {
      for (const carrier of [workerTraceCarrier(), workerTraceCarrier(null), workerTraceCarrier(undefined)]) {
        expect(Object.keys(carrier).sort()).toEqual(['id', 'service']);
        expect(carrier.service).toBe('worker');
        expect(carrier.id).toBeNull();
      }
    });

    it('AC-18: a job enqueued with its carrier carries the job trace id in opts.telemetry, and the line is worker/queue/enqueue', async () => {
      const add = vi.fn(async (name: string, _data: unknown, opts: unknown) => ({ id: 'n1', name, opts }));
      await enqueueJob({ name: 'media', add } as any, 'next-job', { a: 1 }, undefined, workerTraceCarrier(fakeJob()));

      expect(readJobTrace({ opts: add.mock.calls[0][2] as any })).toEqual({ id: 'REQ-1' });
      expect(added[0]).toMatchObject({ service: 'worker', channel: 'queue', operation: 'enqueue', id: 'REQ-1', message: 'Job enqueued' });
      expect(added[0].request).toMatchObject({ job_id: 'w1', queue: MEDIA_QUEUE });
    });

    it('AC-18: MediaProcessor.traceLog() hands every JobDispatcher enqueue the worker carrier of its own job', async () => {
      const { MediaProcessor } = (await vi.importActual<any>('../../../processors/media.processor')) as typeof import('../../../processors/media.processor');
      const { JobDispatcher } = await import('@repo/messaging/job-dispatcher');
      const purge = vi.spyOn(JobDispatcher, 'createPurgeArtistEdgeCacheJob').mockResolvedValue(undefined as never);
      const logFor = vi.fn((operation: string) => workerLogger('media', fakeJob(), { operation }));
      const processor = new MediaProcessor(fakeJob(), {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, logFor, { record: vi.fn().mockResolvedValue(false) } as any);

      await (processor as any).requestEdgePurge(7, logFor('create'));

      const carrier = purge.mock.calls[0][1] as ReturnType<typeof workerTraceCarrier>;
      expect(Object.keys(carrier).sort()).toEqual(['globalContext', 'id', 'service']);
      expect(carrier).toMatchObject({ service: 'worker', id: 'REQ-1' });
      const add = vi.fn(async (name: string, _data: unknown, opts: unknown) => ({ id: 'n2', name, opts }));
      await enqueueJob({ name: 'edge', add } as any, 'purge', {}, undefined, carrier);
      expect(readJobTrace({ opts: add.mock.calls[0][2] as any })).toEqual({ id: 'REQ-1' });
    });

    it('AC-18: the failed handler: a permanent failure line is service worker, channel failed-job and carries the job trace id', async () => {
      const raw = rawFailedJob({ attemptsMade: 3, failedReason: 'boom' });
      await logPermanentJobFailure(raw, new Error('boom'), 'active', workerTraceCarrier(fakeJob()));

      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({ service: 'worker', channel: 'failed-job', id: 'REQ-1', level: 'ERROR', message: 'Job failed permanently' });
      expect(added[0].operation).toBeNull();
      expect(added[0].request).toMatchObject({ job_id: 'w1', job_name: JOB_PROCESS_MEDIA });
    });

    // The queued job's attemptsMade is incremented BEFORE the permanent failure is logged, so it
    // equals the attempt that just failed (not the one before it); the line reads it from there.
    it('AC-18: failed event after the LAST attempt (attemptsMade === opts.attempts): request.attempt is opts.attempts, never one more', async () => {
      const raw = rawFailedJob({ attemptsMade: 3, opts: { attempts: 3 }, failedReason: 'boom' });
      await logPermanentJobFailure(raw, new Error('boom'), 'active', workerTraceCarrier(fakeJob({ attemptsMade: 3 })));
      expect(added).toHaveLength(1);
      expect(added[0].request).toMatchObject({ attempt: 3, max_attempts: 3 });
    });

    it('AC-18: failed event for an UnrecoverableError on the first attempt (attemptsMade 1 after the event): request.attempt is 1', async () => {
      const raw = rawFailedJob({ attemptsMade: 1, opts: { attempts: 3 }, failedReason: 'bad input' });
      const error = Object.assign(new Error('bad input'), { name: 'UnrecoverableError' });
      await logPermanentJobFailure(raw, error, 'active', workerTraceCarrier(fakeJob({ attemptsMade: 1 })));
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({ channel: 'failed-job', message: 'Job failed permanently' });
      expect(added[0].request).toMatchObject({ attempt: 1, max_attempts: 3 });
    });

    it('AC-18: a "failed" event with no job still writes under the worker service', async () => {
      await logPermanentJobFailure(undefined, new Error('stalled'), 'active', workerTraceCarrier(undefined));
      expect(added[0]).toMatchObject({ service: 'worker', channel: 'failed-job', id: '' });
      expect(added[0]).not.toHaveProperty('request');
    });

  });
});
