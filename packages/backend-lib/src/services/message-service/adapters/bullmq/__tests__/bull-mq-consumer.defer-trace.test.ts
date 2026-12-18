/**
 * Plan AC-25 / AC-26 / AC-27: DeferJobError, the lock and trace consumer options, and how
 * BullMqConsumer turns a deferral into BullMQ's moveToDelayed + DelayedError.
 *
 * BullMQ itself is stubbed (no Redis), but `DelayedError` is the real class: BullMQ's Worker skips
 * `moveToFailed` and the `failed` event for exactly that error (bullmq 6.7.13 worker.js:655-662,
 * cited in the plan), so throwing it is what keeps the failed listener silent.
 */
const state = vi.hoisted(() => ({
    workers: [] as {
        name: string;
        processor: (job: any, token?: string, signal?: AbortSignal) => Promise<void>;
        opts: any;
        listeners: Record<string, (...args: any[]) => void>;
    }[],
}));

vi.mock('bullmq', async () => {
    const actual = await vi.importActual<typeof import('bullmq')>('bullmq');
    return {
        DelayedError: actual.DelayedError,
        UnrecoverableError: actual.UnrecoverableError,
        Queue: vi.fn().mockImplementation(function (name: string) {
            return { name, add: vi.fn(), addBulk: vi.fn(), close: vi.fn(async () => undefined), on: vi.fn() };
        }),
        Worker: vi.fn().mockImplementation(function (name: string, processor: any, opts: any) {
            const listeners: Record<string, (...args: any[]) => void> = {};
            const worker = {
                name,
                processor,
                opts,
                listeners,
                on: vi.fn((event: string, fn: (...args: any[]) => void) => {
                    listeners[event] = fn;
                }),
                close: vi.fn(async () => undefined),
                pause: vi.fn(async () => undefined),
                resume: vi.fn(async () => undefined),
                cancelAllJobs: vi.fn(),
                isRunning: vi.fn(() => true),
            };
            state.workers.push(worker);
            return worker;
        }),
    };
});

const traceSpies = vi.hoisted(() => ({
    runJobWithLogs: vi.fn(),
    logPermanentJobFailure: vi.fn(),
}));
vi.mock('../../../../../utils/job-trace', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../../utils/job-trace')>();
    traceSpies.runJobWithLogs.mockImplementation(actual.runJobWithLogs);
    traceSpies.logPermanentJobFailure.mockImplementation(async () => undefined);
    return {
        ...actual,
        runJobWithLogs: traceSpies.runJobWithLogs,
        logPermanentJobFailure: traceSpies.logPermanentJobFailure,
    };
});

import { DelayedError, UnrecoverableError } from 'bullmq';
import { logBuffer, type LogEntry } from '../../../../../config/logging';
import { withJobTrace } from '../../../../../utils/job-trace';
import {
    DeferJobError,
    defineQueue,
    FactoryMessageService,
    UnrecoverableJobError,
    isDeferJobError,
    type MessageJob,
} from '../../../index';
import { deferBullMqJob } from '../defer';
import * as errorsModule from '../../../errors';

type ThumbJobs = { 'set-cover': { mediaId: number } };
const thumbQueue = defineQueue<ThumbJobs>('thumbs');

const create = () =>
    FactoryMessageService.create({
        driver: 'bullmq',
        connection: { host: 'stub' },
        prefix: 'test',
        defaultEnqueueOptions: { attempts: 3 },
    });

const fakeJob = (overrides: Record<string, unknown> = {}) => ({
    id: '7',
    name: 'set-cover',
    data: { mediaId: 1 },
    opts: { attempts: 6, ...withJobTrace({}, 'trace-xyz') },
    attemptsMade: 2,
    timestamp: 1_700_000_000_000,
    queueName: 'thumbs',
    updateProgress: vi.fn(async () => undefined),
    moveToDelayed: vi.fn(async () => undefined),
    ...overrides,
});

let added: LogEntry[];
beforeEach(() => {
    state.workers.length = 0;
    traceSpies.runJobWithLogs.mockClear();
    traceSpies.logPermanentJobFailure.mockClear();
    added = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void added.push(entry));
});
afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('DeferJobError', () => {
    it('AC-25: is exported from errors.ts with name DeferJobError and a readonly delayMs', () => {
        expect(errorsModule.DeferJobError).toBe(DeferJobError);
        const error = new DeferJobError(1500);
        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe('DeferJobError');
        expect(error.delayMs).toBe(1500);
        expect(new DeferJobError(0).delayMs).toBe(0);
    });

    it('AC-25: the constructor throws RangeError for a negative or non-finite delay', () => {
        expect(() => new DeferJobError(-1)).toThrow(RangeError);
        expect(() => new DeferJobError(Number.NaN)).toThrow(RangeError);
        expect(() => new DeferJobError(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    });

    it('AC-25: isDeferJobError matches by instanceof or by name', () => {
        expect(isDeferJobError(new DeferJobError(10))).toBe(true);
        const foreign = Object.assign(new Error('x'), { name: 'DeferJobError', delayMs: 10 });
        expect(isDeferJobError(foreign)).toBe(true);
        expect(isDeferJobError(new Error('plain'))).toBe(false);
        expect(isDeferJobError(undefined)).toBe(false);
    });
});

describe('deferBullMqJob', () => {
    it('AC-27: moves the job to delayed at now + delay with the token and throws DelayedError', async () => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000_000);
        const job = { moveToDelayed: vi.fn(async () => undefined) };
        await expect(deferBullMqJob(job as any, 'tok', 15_000)).rejects.toBeInstanceOf(DelayedError);
        expect(job.moveToDelayed).toHaveBeenCalledWith(1_015_000, 'tok');
    });

    it('AC-27: without a token throws a plain Error and does not move the job', async () => {
        const job = { moveToDelayed: vi.fn(async () => undefined) };
        const error = await deferBullMqJob(job as any, undefined, 15_000).catch((e) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toBeInstanceOf(DelayedError);
        expect(error.message).toBe('Cannot defer a job without its lock token');
        expect(job.moveToDelayed).not.toHaveBeenCalled();
    });
});

describe('BullMqConsumer deferral', () => {
    it('AC-27/AC-11: a handler throwing DeferJobError moves the job to delayed with its token and throws DelayedError; failed listener and permanent-failure log are not used', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(2_000_000);
        const { consumer } = create();
        consumer.consume(thumbQueue, { 'set-cover': vi.fn(async () => Promise.reject(new DeferJobError(17_000))) });
        const job = fakeJob();

        const error = await state.workers[0]!.processor(job, 'lock-token').catch((e) => e);

        expect(error).toBeInstanceOf(DelayedError);
        expect(job.moveToDelayed).toHaveBeenCalledTimes(1);
        expect(job.moveToDelayed).toHaveBeenCalledWith(2_017_000, 'lock-token');
        // The consumer itself never reports a deferral as a failure.
        expect(traceSpies.logPermanentJobFailure).not.toHaveBeenCalled();
        // The attempt counter is BullMQ's: moveToDelayed (skipAttempt) owns it; the consumer never touches it.
        expect(job.attemptsMade).toBe(2);
        // The framework's lifecycle writes "Job deferred", no "attempt failed".
        const queueLines = added.filter((e) => e.channel === 'queue');
        expect(queueLines.map((e) => e.message)).toEqual(['Job started', 'Job deferred']);
        expect(queueLines.find((e) => e.message === 'Job deferred')!.level.toLowerCase()).toBe('info');
        expect(added.some((e) => ['warn', 'error', 'critical'].includes(String(e.level).toLowerCase()))).toBe(false);
    });

    it('AC-27: with no token the attempt fails with a plain Error (not DelayedError)', async () => {
        const { consumer } = create();
        consumer.consume(thumbQueue, { 'set-cover': vi.fn(async () => Promise.reject(new DeferJobError(17_000))) });
        const job = fakeJob();

        const error = await state.workers[0]!.processor(job, undefined).catch((e) => e);

        expect(error).not.toBeInstanceOf(DelayedError);
        expect(error.message).toBe('Cannot defer a job without its lock token');
        expect(job.moveToDelayed).not.toHaveBeenCalled();
    });

    it('AC-27: UnrecoverableJobError handling is unchanged', async () => {
        const { consumer } = create();
        consumer.consume(thumbQueue, { 'set-cover': vi.fn(async () => Promise.reject(new UnrecoverableJobError('gone'))) });
        const job = fakeJob();
        const error = await state.workers[0]!.processor(job, 'tok').catch((e) => e);
        expect(error).toBeInstanceOf(UnrecoverableError);
        expect(error.message).toBe('gone');
        expect(job.moveToDelayed).not.toHaveBeenCalled();
    });
});

describe('ConsumerOptions', () => {
    it('AC-26: lockDurationMs and stalledIntervalMs reach the Worker as lockDuration and stalledInterval', () => {
        const { consumer } = create();
        consumer.consume(thumbQueue, { 'set-cover': vi.fn(async () => undefined) }, {
            concurrency: 2,
            lockDurationMs: 600_000,
            stalledIntervalMs: 600_000,
        });
        expect(state.workers[0]!.opts).toMatchObject({ concurrency: 2, lockDuration: 600_000, stalledInterval: 600_000 });
    });

    it('AC-26: without the lock options the Worker gets neither key', () => {
        const { consumer } = create();
        consumer.consume(thumbQueue, { 'set-cover': vi.fn(async () => undefined) });
        expect(state.workers[0]!.opts).not.toHaveProperty('lockDuration');
        expect(state.workers[0]!.opts).not.toHaveProperty('stalledInterval');
    });

    it('AC-26: a function trace is called per job with a MessageJob, and its carrier reaches runJobWithLogs and logPermanentJobFailure', async () => {
        const trace = vi.fn((job: MessageJob) => ({ service: 'worker', id: `carrier-${job.id}` }));
        const { consumer } = create();
        consumer.consume(thumbQueue, { 'set-cover': vi.fn(async () => undefined) }, { trace });

        await state.workers[0]!.processor(fakeJob({ id: '11' }), 'tok');

        expect(trace).toHaveBeenCalled();
        const seen = trace.mock.calls[0]![0];
        expect(seen).toMatchObject({ id: '11', queue: 'thumbs', name: 'set-cover', payload: { mediaId: 1 }, attempt: 3, maxAttempts: 6, traceId: 'trace-xyz' });
        expect(traceSpies.runJobWithLogs).toHaveBeenCalledTimes(1);
        expect(traceSpies.runJobWithLogs.mock.calls[0]![2]).toMatchObject({ log: { service: 'worker', id: 'carrier-11' } });

        trace.mockClear();
        const failedJob = fakeJob({ id: '12' });
        state.workers[0]!.listeners.failed!(failedJob, new Error('x'), 'active');
        expect(trace).toHaveBeenCalledTimes(1);
        expect(trace.mock.calls[0]![0]).toMatchObject({ id: '12', queue: 'thumbs' });
        expect(traceSpies.logPermanentJobFailure).toHaveBeenCalledTimes(1);
        expect(traceSpies.logPermanentJobFailure.mock.calls[0]![3]).toEqual({ service: 'worker', id: 'carrier-12' });
    });

    it('AC-26: the failed listener with an undefined job gets {} and does not call the trace function', () => {
        const trace = vi.fn(() => ({ id: 'never' }));
        const { consumer } = create();
        consumer.consume(thumbQueue, { 'set-cover': vi.fn(async () => undefined) }, { trace });

        state.workers[0]!.listeners.failed!(undefined, new Error('x'), 'active');

        expect(trace).not.toHaveBeenCalled();
        expect(traceSpies.logPermanentJobFailure.mock.calls[0]![3]).toEqual({});
    });

    it('AC-26: a plain carrier still reaches both runJobWithLogs and logPermanentJobFailure', async () => {
        const carrier = { service: 'api', id: 'PLAIN' };
        const { consumer } = create();
        consumer.consume(thumbQueue, { 'set-cover': vi.fn(async () => undefined) }, { trace: carrier });

        await state.workers[0]!.processor(fakeJob(), 'tok');
        state.workers[0]!.listeners.failed!(fakeJob(), new Error('x'), 'active');

        expect(traceSpies.runJobWithLogs.mock.calls[0]![2]).toMatchObject({ log: carrier });
        expect(traceSpies.logPermanentJobFailure.mock.calls[0]![3]).toBe(carrier);
    });
});
