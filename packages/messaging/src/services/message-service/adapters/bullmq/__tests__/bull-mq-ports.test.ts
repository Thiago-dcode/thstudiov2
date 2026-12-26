/**
 * Amendment 1, BullMQ mapping of the new port behaviour: handler result (AC-41), `lifecycleLogs`
 * (AC-42), `unknownJobs` (AC-43), the scheduler (AC-44), the admin (AC-45) and `ping` (AC-46).
 * BullMQ is stubbed (no Redis); the Redis-backed conformance suite is `bullmq.contract.test.ts`.
 */
const state = vi.hoisted(() => ({
    queues: [] as any[],
    workers: [] as any[],
    client: { status: 'ready', get: vi.fn(async () => null) } as any,
    /** The blocking connection; `undefined` = the worker has none (yet). */
    blocking: { status: 'ready' } as any,
    upsertError: undefined as Error | undefined,
}));

vi.mock('bullmq', async () => {
    const actual = await vi.importActual<typeof import('bullmq')>('bullmq');
    return {
        DelayedError: actual.DelayedError,
        UnrecoverableError: actual.UnrecoverableError,
        Queue: vi.fn().mockImplementation(function (name: string, opts: any) {
            const queue = {
                name,
                opts,
                on: vi.fn(),
                close: vi.fn(async () => undefined),
                upsertJobScheduler: vi.fn(async () => {
                    if (state.upsertError) throw state.upsertError;
                }),
                setGlobalConcurrency: vi.fn(async () => 1),
                removeGlobalConcurrency: vi.fn(async () => 1),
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
                backend: {
                    get client() { return Promise.resolve(state.client); },
                    get blockingClient() { return state.blocking === undefined ? undefined : Promise.resolve(state.blocking); },
                },
                on: vi.fn((event: string, fn: (...args: any[]) => void) => (listeners[event] = fn)),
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

const traceSpies = vi.hoisted(() => ({ runJobWithLogs: vi.fn() }));
vi.mock('../../../../../utils/job-trace', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../../utils/job-trace')>();
    traceSpies.runJobWithLogs.mockImplementation(actual.runJobWithLogs);
    return { ...actual, runJobWithLogs: traceSpies.runJobWithLogs };
});

import { UnrecoverableError } from 'bullmq';
import { logBuffer } from '@repo/logging/config/logging';
import { defineQueue, FactoryMessageService } from '../../../index';

type BackupJobs = { 'database-backup': Record<string, never>; other: { n: number } };
const backupQueue = defineQueue<BackupJobs>('backup');

const create = () => FactoryMessageService.create({ driver: 'bullmq', connection: { url: 'redis://stub' } });

const fakeJob = (overrides: Record<string, unknown> = {}) => ({
    id: '1',
    name: 'database-backup',
    data: {},
    opts: { attempts: 3 },
    attemptsMade: 0,
    timestamp: 1,
    queueName: 'backup',
    updateProgress: vi.fn(async () => undefined),
    ...overrides,
});

beforeEach(() => {
    state.queues.length = 0;
    state.workers.length = 0;
    state.client = { status: 'ready', get: vi.fn(async () => null) };
    state.upsertError = undefined;
    traceSpies.runJobWithLogs.mockClear();
    vi.spyOn(logBuffer, 'add').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('BullMqConsumer: Amendment 1', () => {
    it('AC-41: the processor returns the handler result, so BullMQ stores it as returnvalue', async () => {
        const result = { status: 'done', file: 'x.sql.gz' };
        create().consumer.consume(backupQueue, { 'database-backup': async () => result, other: async () => undefined });
        await expect(state.workers[0].processor(fakeJob(), 'tok')).resolves.toBe(result);
    });

    it('AC-42: lifecycleLogs false reaches runJobWithLogs as lifecycle false; the default is true', async () => {
        const { consumer } = create();
        consumer.consume(backupQueue, { 'database-backup': async () => undefined, other: async () => undefined }, { lifecycleLogs: false });
        consumer.consume(defineQueue<BackupJobs>('backup-2'), { 'database-backup': async () => undefined, other: async () => undefined });
        await state.workers[0].processor(fakeJob(), 'tok');
        await state.workers[1].processor(fakeJob({ queueName: 'backup-2' }), 'tok');
        expect(traceSpies.runJobWithLogs.mock.calls[0]![2]).toMatchObject({ lifecycle: false });
        expect(traceSpies.runJobWithLogs.mock.calls[1]![2]).toMatchObject({ lifecycle: true });
    });

    it("AC-43: unknownJobs 'fail' (default) fails now with UnrecoverableError and the exact text", async () => {
        create().consumer.consume(backupQueue, { 'database-backup': async () => undefined, other: async () => undefined });
        const error = await state.workers[0].processor(fakeJob({ name: 'nope' }), 'tok').catch((e: unknown) => e);
        expect(error).toBeInstanceOf(UnrecoverableError);
        expect((error as Error).message).toBe('No handler for job "nope" on queue "backup"');
    });

    it("AC-43: unknownJobs 'retry' throws a plain Error with the legacy runner's text (retried per attempts)", async () => {
        create().consumer.consume(backupQueue, { 'database-backup': async () => undefined, other: async () => undefined }, { unknownJobs: 'retry' });
        const error = await state.workers[0].processor(fakeJob({ name: 'toString' }), 'tok').catch((e: unknown) => e);
        expect(error).not.toBeInstanceOf(UnrecoverableError);
        expect((error as Error).message).toBe('Job name "toString" not recognized for queue "backup"');
    });

    it('AC-46: ping does a real round trip on the worker client', async () => {
        const handle = create().consumer.consume(backupQueue, { 'database-backup': async () => undefined, other: async () => undefined });
        await expect(handle.ping()).resolves.toBeUndefined();
        expect(state.client.get).toHaveBeenCalledWith('message-service:health-probe');
    });

    it('AC-46: ping rejects on a non-ready connection without reading', async () => {
        const handle = create().consumer.consume(backupQueue, { 'database-backup': async () => undefined, other: async () => undefined });
        state.client = { status: 'reconnecting', get: vi.fn() };
        await expect(handle.ping()).rejects.toThrow('redis connection is "reconnecting"');
        expect(state.client.get).not.toHaveBeenCalled();
    });

    it('AC-46: ping rejects when the blocking connection is not ready, even though commands answer', async () => {
        const handle = create().consumer.consume(backupQueue, { 'database-backup': async () => undefined, other: async () => undefined });
        state.blocking = { status: 'reconnecting' };
        await expect(handle.ping()).rejects.toThrow('blocking redis connection is "reconnecting"');
        state.blocking = { status: 'end' };
        await expect(handle.ping()).rejects.toThrow('blocking redis connection is "end"');
    });

    it('AC-46: ping passes with no blocking connection yet, and once it is ready again', async () => {
        const handle = create().consumer.consume(backupQueue, { 'database-backup': async () => undefined, other: async () => undefined });
        state.blocking = undefined;
        await expect(handle.ping()).resolves.toBeUndefined();
        state.blocking = { status: 'ready' };
        await expect(handle.ping()).resolves.toBeUndefined();
    });

    it('AC-46: a paused or not started consumer is reported by isRunning, not by a blocking-connection failure', async () => {
        const handle = create().consumer.consume(backupQueue, { 'database-backup': async () => undefined, other: async () => undefined });
        await handle.pause();
        expect(handle.isRunning()).toBe(false);
        state.blocking = undefined;
        await expect(handle.ping()).resolves.toBeUndefined();
    });

    it('AC-46: ping rejects when the GET fails, and after close', async () => {
        const handle = create().consumer.consume(backupQueue, { 'database-backup': async () => undefined, other: async () => undefined });
        state.client = { status: 'ready', get: vi.fn(async () => Promise.reject(new Error('frozen'))) };
        await expect(handle.ping()).rejects.toThrow('frozen');
        await handle.close();
        await expect(handle.ping()).rejects.toThrow('closed');
        expect(handle.isRunning()).toBe(false);
    });
});

describe('BullMqScheduler (AC-44)', () => {
    it('upserts a cron schedule with the exact upsertJobScheduler arguments, data omitted without a payload, then closes the queue', async () => {
        await create().scheduler.upsertSchedule(backupQueue, 'database-backup', { cron: '0 3 * * *', tz: 'UTC' }, {
            name: 'database-backup',
            options: { attempts: 3, backoff: { type: 'exponential', delayMs: 300_000 }, removeOnComplete: 30, removeOnFail: 30 },
        });
        const queue = state.queues[0];
        expect(queue.name).toBe('backup');
        expect(queue.opts).toEqual({ connection: { url: 'redis://stub' } });
        expect(queue.on).toHaveBeenCalledWith('error', expect.any(Function));
        expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
            'database-backup',
            { pattern: '0 3 * * *', tz: 'UTC' },
            {
                name: 'database-backup',
                opts: { attempts: 3, backoff: { type: 'exponential', delay: 300_000 }, removeOnComplete: 30, removeOnFail: 30 },
            },
        );
        expect(queue.upsertJobScheduler.mock.calls[0][2]).not.toHaveProperty('data');
        expect(queue.close).toHaveBeenCalledTimes(1);
    });

    it('maps everyMs to every and passes a payload as data', async () => {
        await create().scheduler.upsertSchedule(backupQueue, 'other', { everyMs: 5_000 }, { name: 'other', payload: { n: 1 } });
        expect(state.queues[0].upsertJobScheduler).toHaveBeenCalledWith('other', { every: 5_000 }, { name: 'other', data: { n: 1 }, opts: {} });
    });

    it('closes the queue even when the upsert throws', async () => {
        state.upsertError = new Error('redis down');
        await expect(create().scheduler.upsertSchedule(backupQueue, 'x', { everyMs: 1 }, { name: 'other' })).rejects.toThrow('redis down');
        expect(state.queues[0].close).toHaveBeenCalledTimes(1);
    });

    it('refuses an empty id or cron, or a non-positive-integer everyMs, with RangeError and opens nothing', async () => {
        const { scheduler } = create();
        await expect(scheduler.upsertSchedule(backupQueue, '', { everyMs: 1 }, { name: 'other' })).rejects.toThrow(RangeError);
        await expect(scheduler.upsertSchedule(backupQueue, 'a', { cron: '' }, { name: 'other' })).rejects.toThrow(RangeError);
        for (const everyMs of [0, -1, 1.5, Number.NaN]) {
            await expect(scheduler.upsertSchedule(backupQueue, 'a', { everyMs }, { name: 'other' })).rejects.toThrow(RangeError);
        }
        expect(state.queues).toHaveLength(0);
    });
});

describe('BullMqQueueAdmin (AC-45)', () => {
    it('sets a positive limit and clears with undefined, each on a closed short-lived queue', async () => {
        const { admin } = create();
        await admin.setGlobalConcurrency(backupQueue, 2);
        await admin.setGlobalConcurrency(backupQueue, undefined);
        expect(state.queues[0].setGlobalConcurrency).toHaveBeenCalledWith(2);
        expect(state.queues[0].removeGlobalConcurrency).not.toHaveBeenCalled();
        expect(state.queues[1].removeGlobalConcurrency).toHaveBeenCalledTimes(1);
        expect(state.queues.every((queue) => queue.close.mock.calls.length === 1)).toBe(true);
    });

    it('refuses 0, negatives and fractions with RangeError', async () => {
        const { admin } = create();
        for (const limit of [0, -1, 1.5]) await expect(admin.setGlobalConcurrency(backupQueue, limit)).rejects.toThrow(RangeError);
        expect(state.queues).toHaveLength(0);
    });
});
