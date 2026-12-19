const state = vi.hoisted(() => ({
    queues: [] as { name: string; opts: any; add: any; addBulk: any; close: any; on: any }[],
    workers: [] as {
        name: string;
        processor: (job: any, token?: string, signal?: AbortSignal) => Promise<void>;
        opts: any;
        listeners: Record<string, (...args: any[]) => void>;
        close: any;
        pause: any;
        resume: any;
        cancelAllJobs: any;
        isRunning: any;
    }[],
}));

// No Redis: `Queue` and `Worker` are stubs recording what they were given.
vi.mock('bullmq', () => {
    class UnrecoverableError extends Error {
        override name = 'UnrecoverableError';
    }
    return {
        UnrecoverableError,
        Queue: vi.fn().mockImplementation(function (name: string, opts: any) {
            let n = 0;
            const queue = {
                name,
                opts,
                add: vi.fn(async (jobName: string, data: unknown, jobOpts: any) => ({
                    id: jobOpts?.jobId ?? String(++n),
                    name: jobName,
                    data,
                    opts: jobOpts,
                })),
                addBulk: vi.fn(async (jobs: any[]) => jobs.map((job) => ({ id: String(++n), ...job }))),
                close: vi.fn(async () => undefined),
                on: vi.fn(),
            };
            state.queues.push(queue);
            return queue;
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
                isRunning: vi.fn(() => opts.autorun !== false),
            };
            state.workers.push(worker);
            return worker;
        }),
    };
});

import { UnrecoverableError } from 'bullmq';
import { withJobTrace } from '../../../../../utils/job-trace';
import {
    ConsumerAlreadyRunningError,
    defineQueue,
    FactoryMessageService,
    UnrecoverableJobError,
    type JobHandlers,
    type MessageJob,
} from '../../../index';

type MailJobs = {
    'send-welcome': { userId: string };
    'send-reset': { userId: string; token: string };
};
type MediaJobs = {
    compress: { mediaId: string; quality: number };
};
const mailQueue = defineQueue<MailJobs>('mail');
const mediaQueue = defineQueue<MediaJobs>('media');

const create = () =>
    FactoryMessageService.create({
        driver: 'bullmq',
        connection: { host: 'stub' },
        prefix: 'test',
        defaultEnqueueOptions: { attempts: 3, removeOnComplete: true },
    });

const fakeJob = (overrides: Record<string, unknown> = {}) => ({
    id: '42',
    name: 'send-welcome',
    data: { userId: 'u1' },
    opts: { attempts: 3, ...withJobTrace({}, 'trace-1') },
    attemptsMade: 0,
    timestamp: 1_700_000_000_000,
    queueName: 'mail',
    updateProgress: vi.fn(async () => undefined),
    ...overrides,
});

beforeEach(() => {
    state.queues.length = 0;
    state.workers.length = 0;
});

describe('BullMQ producer', () => {
    it('enqueues on a lazily opened, reused queue with mapped options over the defaults', async () => {
        const { producer } = create();

        const enqueued = await producer.enqueue(mailQueue, 'send-reset', { userId: 'u1', token: 't' }, {
            jobId: 'reset-u1',
            delayMs: 500,
            backoff: { type: 'exponential', delayMs: 1000 },
            deduplicationId: 'dedupe',
            attempts: undefined,
        });
        await producer.enqueue(mailQueue, 'send-welcome', { userId: 'u2' });

        expect(state.queues).toHaveLength(1);
        expect(state.queues[0]!.name).toBe('mail');
        expect(state.queues[0]!.opts).toMatchObject({ connection: { host: 'stub' }, prefix: 'test' });
        expect(state.queues[0]!.on).toHaveBeenCalledWith('error', expect.any(Function));

        const [name, data, opts] = state.queues[0]!.add.mock.calls[0];
        expect(name).toBe('send-reset');
        expect(data).toEqual({ userId: 'u1', token: 't' });
        expect(opts).toMatchObject({
            jobId: 'reset-u1',
            delay: 500,
            attempts: 3,
            removeOnComplete: true,
            backoff: { type: 'exponential', delay: 1000 },
            deduplication: { id: 'dedupe' },
        });
        expect(opts).not.toHaveProperty('trace');
        expect(enqueued).toEqual({ id: 'reset-u1', queue: 'mail', name: 'send-reset' });
    });

    it('maps rich deduplication options (ttlMs, extend, replace) to BullMQ deduplication', async () => {
        const { producer } = create();

        await producer.enqueue(mailQueue, 'send-welcome', { userId: 'u1' }, {
            delayMs: 30_000,
            deduplication: { id: 'welcome-u1', ttlMs: 30_000, extend: true, replace: true },
        });
        await producer.enqueue(mailQueue, 'send-welcome', { userId: 'u2' }, {
            deduplication: { id: 'throttle-u2', ttlMs: 900_000 },
        });

        expect(state.queues[0]!.add.mock.calls[0][2]).toMatchObject({
            delay: 30_000,
            deduplication: { id: 'welcome-u1', ttl: 30_000, extend: true, replace: true },
        });
        expect(state.queues[0]!.add.mock.calls[1][2].deduplication).toEqual({
            id: 'throttle-u2',
            ttl: 900_000,
        });
    });

    it('carries the trace id of the caller on the job', async () => {
        const { producer } = create();
        await producer.enqueue(mediaQueue, 'compress', { mediaId: 'm1', quality: 80 }, { trace: { id: 'trace-9' } });

        const [, , opts] = state.queues[0]!.add.mock.calls[0];
        expect(JSON.parse(opts.telemetry.metadata)).toEqual({ v: 1, id: 'trace-9' });
    });

    it('enqueues in bulk, keeping each name with its payload, and skips empty batches', async () => {
        const { producer } = create();
        expect(await producer.enqueueBulk(mailQueue, [])).toEqual([]);
        expect(state.queues).toHaveLength(0);

        const added = await producer.enqueueBulk(mailQueue, [
            { name: 'send-welcome', payload: { userId: 'a' } },
            { name: 'send-reset', payload: { userId: 'b', token: 't' }, options: { priority: 2 } },
        ]);

        const [jobs] = state.queues[0]!.addBulk.mock.calls[0];
        expect(jobs[1]).toMatchObject({ name: 'send-reset', data: { userId: 'b', token: 't' }, opts: { priority: 2, attempts: 3 } });
        expect(added.map((job) => job.name)).toEqual(['send-welcome', 'send-reset']);
    });

    it('closes every queue it opened', async () => {
        const { producer } = create();
        await producer.enqueue(mailQueue, 'send-welcome', { userId: 'a' });
        await producer.enqueue(mediaQueue, 'compress', { mediaId: 'm', quality: 1 });
        await producer.close();
        expect(state.queues.every((queue) => queue.close.mock.calls.length === 1)).toBe(true);
    });

    it('refuses to enqueue once closed instead of opening a queue nobody closes', async () => {
        const { producer } = create();
        await producer.close();
        await expect(producer.enqueue(mailQueue, 'send-welcome', { userId: 'a' })).rejects.toThrow('closed');
        expect(state.queues).toHaveLength(0);
    });
});

describe('BullMQ consumer', () => {
    const handlers = () => ({
        'send-welcome': vi.fn(async (_job: MessageJob<'send-welcome', { userId: string }>) => undefined),
        'send-reset': vi.fn(async (_job: MessageJob<'send-reset', { userId: string; token: string }>) => undefined),
    });

    it('starts one worker with mapped options and listens for failed and error', () => {
        const { consumer } = create();
        const handle = consumer.consume(mailQueue, handlers(), { concurrency: 4, rateLimit: { max: 10, durationMs: 1000 } });

        expect(handle.queue).toBe('mail');
        const worker = state.workers[0]!;
        expect(worker.name).toBe('mail');
        expect(worker.opts).toMatchObject({
            connection: { host: 'stub' },
            prefix: 'test',
            concurrency: 4,
            autorun: true,
            limiter: { max: 10, duration: 1000 },
        });
        expect(Object.keys(worker.listeners).sort()).toEqual(['error', 'failed']);
    });

    it('routes a job to the handler of its name with a driver-neutral job', async () => {
        const { consumer } = create();
        const h = handlers();
        consumer.consume(mailQueue, h);
        const signal = new AbortController().signal;

        await state.workers[0]!.processor(fakeJob(), 'token', signal);

        expect(h['send-reset']).not.toHaveBeenCalled();
        const job = h['send-welcome'].mock.calls[0]![0];
        expect(job).toMatchObject({
            id: '42',
            queue: 'mail',
            name: 'send-welcome',
            payload: { userId: 'u1' },
            attempt: 1,
            maxAttempts: 3,
            isFinalAttempt: false,
            traceId: 'trace-1',
            enqueuedAt: 1_700_000_000_000,
        });
        expect(job.signal).toBe(signal);
        await job.updateProgress(50);
    });

    it('fails a job with no handler as unrecoverable, and never reaches the prototype', async () => {
        const { consumer } = create();
        consumer.consume(mailQueue, handlers());
        const run = state.workers[0]!.processor;

        await expect(run(fakeJob({ name: 'unknown-job' }))).rejects.toBeInstanceOf(UnrecoverableError);
        await expect(run(fakeJob({ name: 'toString' }))).rejects.toBeInstanceOf(UnrecoverableError);
    });

    it('maps UnrecoverableJobError to BullMQ UnrecoverableError and rethrows other errors as they are', async () => {
        const { consumer } = create();
        const h = handlers();
        h['send-welcome'].mockRejectedValueOnce(new UnrecoverableJobError('user gone'));
        const boom = new Error('smtp down');
        h['send-reset'].mockRejectedValueOnce(boom);
        consumer.consume(mailQueue, h);
        const run = state.workers[0]!.processor;

        await expect(run(fakeJob())).rejects.toMatchObject({ name: 'UnrecoverableError', message: 'user gone' });
        await expect(run(fakeJob({ name: 'send-reset', data: { userId: 'u', token: 't' } }))).rejects.toBe(boom);
    });

    it('refuses a second consumer for the same queue until the first is closed', async () => {
        const { consumer } = create();
        const handle = consumer.consume(mailQueue, handlers());
        expect(() => consumer.consume(mailQueue, handlers())).toThrow(ConsumerAlreadyRunningError);

        await handle.close();
        expect(state.workers[0]!.close).toHaveBeenCalled();
        expect(() => consumer.consume(mailQueue, handlers())).not.toThrow();
    });

    it('resume always goes through worker.resume: it starts an autoStart:false worker and un-pauses a paused one', async () => {
        const { consumer } = create();
        const handle = consumer.consume(mediaQueue, { compress: async () => undefined }, { autoStart: false });
        const worker = state.workers[0]!;
        expect(worker.opts.autorun).toBe(false);

        await handle.resume();
        await handle.pause();
        // After pause BullMQ's run loop has ended (isRunning false): resume must still un-pause.
        worker.isRunning.mockReturnValue(false);
        await handle.resume();
        expect(worker.pause).toHaveBeenCalledTimes(1);
        expect(worker.resume).toHaveBeenCalledTimes(2);
    });

    it('aborts the running jobs before closing, so handlers see their signal aborted', async () => {
        const { consumer } = create();
        const handle = consumer.consume(mailQueue, handlers());
        await handle.close();
        const worker = state.workers[0]!;
        expect(worker.cancelAllJobs).toHaveBeenCalledTimes(1);
        expect(worker.cancelAllJobs.mock.invocationCallOrder[0]).toBeLessThan(worker.close.mock.invocationCallOrder[0]);
    });

    it('closes every worker it started', async () => {
        const { consumer } = create();
        consumer.consume(mailQueue, handlers());
        consumer.consume(mediaQueue, { compress: async () => undefined });
        await consumer.close();
        expect(state.workers.every((worker) => worker.close.mock.calls.length === 1)).toBe(true);
    });
});

describe('defineQueue', () => {
    it('returns a frozen handle carrying only the name', () => {
        expect(mailQueue).toEqual({ name: 'mail' });
        expect(Object.isFrozen(mailQueue)).toBe(true);
    });

    it('refuses an empty name or one with the Redis key separator', () => {
        expect(() => defineQueue('')).toThrow();
        expect(() => defineQueue('a:b')).toThrow();
    });
});

describe('contract typing (compile time)', () => {
    it('rejects wrong queues, jobs, payloads and incomplete handler maps', () => {
        const { producer, consumer } = create();
        // Never called: the assertions are the `@ts-expect-error` lines, checked by tsc.
        const typeChecks = () => {
            // @ts-expect-error a bare queue name is not a typed queue definition
            void producer.enqueue('mail', 'send-welcome', { userId: 'a' });
            // @ts-expect-error job of another queue
            void producer.enqueue(mailQueue, 'compress', { mediaId: 'm', quality: 1 });
            // @ts-expect-error payload missing a field
            void producer.enqueue(mailQueue, 'send-reset', { userId: 'a' });
            // @ts-expect-error payload of the wrong type
            void producer.enqueue(mediaQueue, 'compress', { mediaId: 'm', quality: 'high' });
            void producer.enqueueBulk(mailQueue, [
                // @ts-expect-error a bulk entry's payload must match its own name
                { name: 'send-welcome', payload: { userId: 'a', token: 1 } },
            ]);
            const unionName = 'send-reset' as 'send-welcome' | 'send-reset';
            // @ts-expect-error a union-typed name needs a payload valid for each name it can be
            void producer.enqueue(mailQueue, unionName, { userId: 'a' });
            // @ts-expect-error a handler is missing
            consumer.consume(mailQueue, { 'send-welcome': async () => undefined });
            const typed: JobHandlers<MediaJobs> = {
                compress: async (job) => {
                    expectTypeOf(job.payload.quality).toEqualTypeOf<number>();
                    expectTypeOf(job.name).toEqualTypeOf<'compress'>();
                },
            };
            consumer.consume(mediaQueue, typed);

            // A contract may be written with interfaces.
            interface PingJobs {
                ping: { at: number };
            }
            const pingQueue = defineQueue<PingJobs>('ping');
            void producer.enqueue(pingQueue, 'ping', { at: 1 });
            // @ts-expect-error wrong payload on an interface contract
            void producer.enqueue(pingQueue, 'ping', { at: 'now' });
        };
        expect(typeof typeChecks).toBe('function');
    });
});
