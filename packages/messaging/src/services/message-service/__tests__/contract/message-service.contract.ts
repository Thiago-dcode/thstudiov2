/**
 * The message-service conformance suite (Amendment 1, AC-58). Every adapter runs it through its own
 * `*.contract.test.ts`: `describeMessageServiceContract(label, createHarness)`. This file has no
 * `.test.ts` suffix, so it is never collected on its own.
 *
 * Adapter-agnostic: only the ports, plus a small adapter-specific `ContractProbe` for the read side
 * the ports deliberately lack. Real timers and short delays, so the same cases run against Redis.
 * Log lines are read from `logBuffer.add`, as the other message-service tests do.
 */
import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { ConsumerAlreadyRunningError, DeferJobError, UnrecoverableJobError } from '../../errors';
import { defineQueue } from '../../define-queue';
import type { JobHandlers, JobMap, MessageJob, MessageService, QueueDefinition, ScheduleRepeat } from '../../ports';

export type ContractJobState = 'waiting' | 'delayed' | 'active' | 'completed' | 'failed' | 'missing';

/** The adapter-specific read side the ports deliberately do not have. */
export type ContractProbe = {
    jobState(queue: string, id: string): Promise<ContractJobState>;
    jobResult(queue: string, id: string): Promise<unknown>;
    attemptsMade(queue: string, id: string): Promise<number>;
    globalConcurrency(queue: string): Promise<number | undefined>;
    schedules(queue: string): Promise<{ id: string; repeat: ScheduleRepeat }[]>;
    /** Makes the consumers' connection unusable, where the adapter can. */
    breakConnection?(): Promise<void>;
    /**
     * Undoes `breakConnection`, so the ports can close cleanly. Needed where closing waits for the
     * backend (BullMQ's `Worker.close` does not return while Redis is unreachable).
     */
    restoreConnection?(): Promise<void>;
};

export type ContractHarness = {
    service: MessageService;
    probe: ContractProbe;
    cleanup(): Promise<void>;
};

type Jobs = { work: { n: number }; other: { s: string } };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `check` until it is truthy (or throws on timeout). */
async function waitFor<T>(check: () => T | Promise<T>, { timeoutMs = 5_000, label = 'condition' } = {}): Promise<T> {
    const start = Date.now();
    for (;;) {
        const value = await check();
        if (value) return value;
        if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
        await sleep(20);
    }
}

let queueCounter = 0;
const uniqueQueue = (label: string) =>
    defineQueue<Jobs>(`contract-${label}-${process.pid}-${Date.now().toString(36)}-${++queueCounter}`);

export function describeMessageServiceContract(label: string, createHarness: () => Promise<ContractHarness>) {
    describe(`message-service contract: ${label}`, () => {
        let harness: ContractHarness;
        let lines: LogEntry[];
        const queueLines = (queue: QueueDefinition<JobMap>, message: string) =>
            lines.filter((entry) => {
                const extra = (entry.extraInfo ?? {}) as Record<string, unknown>;
                return entry.message === message && (extra.queue === queue.name || extra.queueName === queue.name);
            });

        beforeEach(async () => {
            lines = [];
            vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
            harness = await createHarness();
        });
        afterEach(async () => {
            await harness.cleanup();
            vi.restoreAllMocks();
        });

        const noop = async () => undefined;
        const handlersWith = (work: JobHandlers<Jobs>['work'], other: JobHandlers<Jobs>['other'] = noop): JobHandlers<Jobs> => ({
            work,
            other,
        });

        it('C1: an enqueued job runs its named handler once with the driver-neutral job', async () => {
            const queue = uniqueQueue('c1');
            const seen: MessageJob[] = [];
            const other = vi.fn(noop);
            harness.service.consumer.consume(queue, handlersWith(async (job) => void seen.push(job), other));

            const enqueued = await harness.service.producer.enqueue(queue, 'work', { n: 1 }, { attempts: 2, trace: { id: 'trace-c1' } });

            await waitFor(() => seen.length === 1, { label: 'C1 handler' });
            await sleep(50);
            expect(seen).toHaveLength(1);
            expect(other).not.toHaveBeenCalled();
            expect(enqueued).toMatchObject({ queue: queue.name, name: 'work' });
            expect(seen[0]).toMatchObject({
                id: enqueued.id,
                queue: queue.name,
                name: 'work',
                payload: { n: 1 },
                attempt: 1,
                maxAttempts: 2,
                isFinalAttempt: false,
                traceId: 'trace-c1',
            });
        });

        it('C2: enqueueBulk keeps each name with its payload, in order', async () => {
            const queue = uniqueQueue('c2');
            const seen: [string, unknown][] = [];
            const record = async (job: MessageJob) => void seen.push([job.name, job.payload]);
            // Started only once all three are queued, so the run order is the queue order.
            const handle = harness.service.consumer.consume(queue, handlersWith(record, record), { autoStart: false });
            const added = await harness.service.producer.enqueueBulk(queue, [
                { name: 'work', payload: { n: 1 } },
                { name: 'other', payload: { s: 'b' } },
                { name: 'work', payload: { n: 3 } },
            ]);
            expect(added.map((job) => job.name)).toEqual(['work', 'other', 'work']);
            await handle.resume();
            await waitFor(() => seen.length === 3, { label: 'C2 jobs' });
            expect(seen).toEqual([['work', { n: 1 }], ['other', { s: 'b' }], ['work', { n: 3 }]]);
            await handle.close();
        });

        it('C3: a repeated jobId is ignored while the first exists; a deduplicationId absorbs while unfinished', async () => {
            const queue = uniqueQueue('c3');
            const { producer } = harness.service;
            const a = await producer.enqueue(queue, 'work', { n: 1 }, { jobId: 'same' });
            const b = await producer.enqueue(queue, 'work', { n: 2 }, { jobId: 'same' });
            expect(b.id).toBe(a.id);
            const c = await producer.enqueue(queue, 'other', { s: 'x' }, { deduplicationId: 'dedupe', jobId: 'd1' });
            const d = await producer.enqueue(queue, 'other', { s: 'y' }, { deduplicationId: 'dedupe', jobId: 'd2' });
            expect(d.id).toBe(c.id);

            const work = vi.fn(noop);
            const other = vi.fn(noop);
            harness.service.consumer.consume(queue, handlersWith(work, other));
            await waitFor(() => work.mock.calls.length === 1 && other.mock.calls.length === 1, { label: 'C3 jobs' });
            await sleep(100);
            expect(work).toHaveBeenCalledTimes(1);
            expect(work.mock.calls[0]![0].payload).toEqual({ n: 1 });
            expect(other).toHaveBeenCalledTimes(1);
            expect(await harness.probe.jobState(queue.name, 'd2')).toBe('missing');
        });

        it('C4: delayMs parks the job in delayed, then it runs', async () => {
            const queue = uniqueQueue('c4');
            const work = vi.fn(noop);
            harness.service.consumer.consume(queue, handlersWith(work));
            const job = await harness.service.producer.enqueue(queue, 'work', { n: 1 }, { delayMs: 400, removeOnComplete: false });
            expect(await harness.probe.jobState(queue.name, job.id!)).toBe('delayed');
            expect(work).not.toHaveBeenCalled();
            await waitFor(() => work.mock.calls.length === 1, { label: 'C4 delayed job' });
            await waitFor(async () => (await harness.probe.jobState(queue.name, job.id!)) === 'completed', { label: 'C4 completed' });
        });

        it('C5: a failing handler is retried up to attempts, isFinalAttempt on the last, then one permanent-failure line', async () => {
            const queue = uniqueQueue('c5');
            const finals: boolean[] = [];
            harness.service.consumer.consume(
                queue,
                handlersWith(async (job) => {
                    finals.push(job.isFinalAttempt);
                    throw new Error('boom');
                }),
            );
            const job = await harness.service.producer.enqueue(queue, 'work', { n: 1 }, {
                attempts: 3,
                backoff: { type: 'fixed', delayMs: 50 },
                removeOnFail: false,
            });
            await waitFor(async () => (await harness.probe.jobState(queue.name, job.id!)) === 'failed', { label: 'C5 failed' });
            expect(finals).toEqual([false, false, true]);
            expect(await harness.probe.attemptsMade(queue.name, job.id!)).toBe(3);
            await waitFor(() => queueLines(queue, 'Job failed permanently').length === 1, { label: 'C5 permanent line' });
            await sleep(50);
            expect(queueLines(queue, 'Job failed permanently')).toHaveLength(1);
            expect(queueLines(queue, 'Job attempt failed')).toHaveLength(2);
        });

        it('C6: UnrecoverableJobError fails the job after one attempt', async () => {
            const queue = uniqueQueue('c6');
            const work = vi.fn(async () => {
                throw new UnrecoverableJobError('record gone');
            });
            harness.service.consumer.consume(queue, handlersWith(work));
            const job = await harness.service.producer.enqueue(queue, 'work', { n: 1 }, { attempts: 3, removeOnFail: false });
            await waitFor(async () => (await harness.probe.jobState(queue.name, job.id!)) === 'failed', { label: 'C6 failed' });
            expect(work).toHaveBeenCalledTimes(1);
            await waitFor(() => queueLines(queue, 'Job failed permanently').length === 1, { label: 'C6 permanent line' });
        });

        it('C7: DeferJobError parks the job in delayed without consuming the attempt or failing, then reruns it', async () => {
            const queue = uniqueQueue('c7');
            let calls = 0;
            const attempts: number[] = [];
            harness.service.consumer.consume(
                queue,
                handlersWith(async (job) => {
                    attempts.push(job.attempt);
                    if (++calls === 1) throw new DeferJobError(300);
                }),
            );
            const job = await harness.service.producer.enqueue(queue, 'work', { n: 1 }, { attempts: 1, removeOnComplete: false });
            await waitFor(async () => (await harness.probe.jobState(queue.name, job.id!)) === 'delayed', { label: 'C7 delayed' });
            expect(await harness.probe.attemptsMade(queue.name, job.id!)).toBe(0);
            await waitFor(async () => (await harness.probe.jobState(queue.name, job.id!)) === 'completed', { label: 'C7 rerun' });
            expect(attempts).toEqual([1, 1]);
            expect(queueLines(queue, 'Job deferred')).toHaveLength(1);
            expect(queueLines(queue, 'Job failed permanently')).toHaveLength(0);
            expect(queueLines(queue, 'Job attempt failed')).toHaveLength(0);
        });

        it("C8: the handler's resolved value is the job result", async () => {
            const queue = uniqueQueue('c8');
            harness.service.consumer.consume(queue, handlersWith(async () => ({ status: 'done', size: 3 })));
            const job = await harness.service.producer.enqueue(queue, 'work', { n: 1 }, { removeOnComplete: false });
            await waitFor(async () => (await harness.probe.jobState(queue.name, job.id!)) === 'completed', { label: 'C8 completed' });
            expect(await harness.probe.jobResult(queue.name, job.id!)).toEqual({ status: 'done', size: 3 });
        });

        it('C9: lifecycleLogs false writes no started/completed lines, but a final failure still logs', async () => {
            const queue = uniqueQueue('c9');
            harness.service.consumer.consume(
                queue,
                handlersWith(noop, async () => {
                    throw new Error('nope');
                }),
                { lifecycleLogs: false },
            );
            const ok = await harness.service.producer.enqueue(queue, 'work', { n: 1 }, { removeOnComplete: false });
            const bad = await harness.service.producer.enqueue(queue, 'other', { s: 'x' }, { attempts: 1, removeOnFail: false });
            await waitFor(async () => (await harness.probe.jobState(queue.name, ok.id!)) === 'completed', { label: 'C9 ok' });
            await waitFor(async () => (await harness.probe.jobState(queue.name, bad.id!)) === 'failed', { label: 'C9 bad' });
            await waitFor(() => queueLines(queue, 'Job failed permanently').length === 1, { label: 'C9 permanent line' });
            expect(queueLines(queue, 'Job started')).toHaveLength(0);
            expect(queueLines(queue, 'Job completed')).toHaveLength(0);
        });

        it("C10: unknownJobs 'fail' skips the remaining attempts; 'retry' uses them all", async () => {
            const failQueue = uniqueQueue('c10f');
            const retryQueue = uniqueQueue('c10r');
            const only = { work: noop } as unknown as JobHandlers<Jobs>;
            harness.service.consumer.consume(failQueue, only);
            harness.service.consumer.consume(retryQueue, only, { unknownJobs: 'retry' });
            const a = await harness.service.producer.enqueue(failQueue, 'other', { s: 'x' }, { attempts: 3, removeOnFail: false });
            const b = await harness.service.producer.enqueue(retryQueue, 'other', { s: 'x' }, {
                attempts: 2,
                backoff: { type: 'fixed', delayMs: 20 },
                removeOnFail: false,
            });
            await waitFor(async () => (await harness.probe.jobState(failQueue.name, a.id!)) === 'failed', { label: 'C10 fail' });
            await waitFor(async () => (await harness.probe.jobState(retryQueue.name, b.id!)) === 'failed', { label: 'C10 retry' });
            expect(await harness.probe.attemptsMade(failQueue.name, a.id!)).toBe(1);
            expect(await harness.probe.attemptsMade(retryQueue.name, b.id!)).toBe(2);
        });

        it('C11: upserting one id twice keeps one schedule (last wins); everyMs produces jobs; bad input is a RangeError', async () => {
            const queue = uniqueQueue('c11');
            const { scheduler } = harness.service;
            await scheduler.upsertSchedule(queue, 'nightly', { cron: '0 3 * * *', tz: 'UTC' }, { name: 'work', payload: { n: 1 } });
            await scheduler.upsertSchedule(queue, 'nightly', { cron: '0 4 * * *', tz: 'UTC' }, { name: 'work', payload: { n: 1 } });
            const schedules = await harness.probe.schedules(queue.name);
            expect(schedules).toHaveLength(1);
            expect(schedules[0]).toMatchObject({ id: 'nightly', repeat: { cron: '0 4 * * *' } });

            const ticks = uniqueQueue('c11t');
            const work = vi.fn(noop);
            harness.service.consumer.consume(ticks, handlersWith(work));
            await scheduler.upsertSchedule(ticks, 'tick', { everyMs: 100 }, { name: 'work', payload: { n: 2 }, options: { removeOnComplete: true } });
            await waitFor(() => work.mock.calls.length >= 1, { label: 'C11 scheduled job' });
            expect(work.mock.calls[0]![0].payload).toEqual({ n: 2 });

            await expect(scheduler.upsertSchedule(queue, '', { everyMs: 1 }, { name: 'work' })).rejects.toThrow(RangeError);
            await expect(scheduler.upsertSchedule(queue, 'x', { cron: '' }, { name: 'work' })).rejects.toThrow(RangeError);
            await expect(scheduler.upsertSchedule(queue, 'x', { everyMs: 0 }, { name: 'work' })).rejects.toThrow(RangeError);
            await expect(scheduler.upsertSchedule(queue, 'x', { everyMs: 1.5 }, { name: 'work' })).rejects.toThrow(RangeError);
        });

        it('C12: setGlobalConcurrency sets and clears idempotently; 0 and 1.5 are RangeErrors', async () => {
            const queue = uniqueQueue('c12');
            const { admin } = harness.service;
            await admin.setGlobalConcurrency(queue, 2);
            await admin.setGlobalConcurrency(queue, 2);
            expect(await harness.probe.globalConcurrency(queue.name)).toBe(2);
            await admin.setGlobalConcurrency(queue, undefined);
            await admin.setGlobalConcurrency(queue, undefined);
            expect(await harness.probe.globalConcurrency(queue.name)).toBeUndefined();
            await expect(admin.setGlobalConcurrency(queue, 0)).rejects.toThrow(RangeError);
            await expect(admin.setGlobalConcurrency(queue, 1.5)).rejects.toThrow(RangeError);
        });

        it('C13: ping resolves while running and rejects after close (and after a broken connection, where supported)', async () => {
            const queue = uniqueQueue('c13');
            const handle = harness.service.consumer.consume(queue, handlersWith(noop));
            await expect(handle.ping()).resolves.toBeUndefined();
            if (harness.probe.breakConnection) {
                const other = harness.service.consumer.consume(uniqueQueue('c13b'), handlersWith(noop));
                // Working first, so the rejection below is caused by the broken connection.
                await expect(other.ping()).resolves.toBeUndefined();
                await harness.probe.breakConnection();
                await expect(other.ping()).rejects.toThrow();
                await expect(handle.ping()).rejects.toThrow();
                if (harness.probe.restoreConnection) {
                    // And it recovers: once the backend is back, ping resolves again on its own.
                    await harness.probe.restoreConnection();
                    for (const consumer of [other, handle]) {
                        await waitFor(() => consumer.ping().then(() => true, () => false), {
                            timeoutMs: 15_000,
                            label: 'C13 ping after the connection came back',
                        });
                    }
                }
                await other.close();
            }
            await handle.close();
            await expect(handle.ping()).rejects.toThrow();
        });

        /**
         * One job per state on `queue`: `waiting-1` (waiting, then active once a consumer starts),
         * `delayed-1`, `failed-1`, `completed-1`. `startConsumer` returns the gate that frees `waiting-1`.
         */
        const seedWaitingAndDelayed = async (queue: QueueDefinition<Jobs>) => {
            const { producer } = harness.service;
            await producer.enqueue(queue, 'work', { n: 1 }, { jobId: 'waiting-1' });
            await producer.enqueue(queue, 'work', { n: 2 }, { jobId: 'delayed-1', delayMs: 60_000 });
        };
        const startConsumer = async (queue: QueueDefinition<Jobs>) => {
            const { producer, consumer } = harness.service;
            let release!: () => void;
            const gate = new Promise<void>((resolve) => (release = resolve));
            let entered = false;
            consumer.consume(
                queue,
                handlersWith(async (job) => {
                    if (job.payload.n === 1) {
                        entered = true;
                        await gate;
                    }
                    if (job.payload.n === 3) throw new UnrecoverableJobError('inspect failure');
                }),
                { concurrency: 3 },
            );
            await producer.enqueue(queue, 'work', { n: 3 }, { jobId: 'failed-1', removeOnFail: false });
            await producer.enqueue(queue, 'work', { n: 4 }, { jobId: 'completed-1', removeOnComplete: false });
            await waitFor(() => entered, { label: 'inspect active' });
            await waitFor(async () => (await harness.probe.jobState(queue.name, 'failed-1')) === 'failed', { label: 'inspect failed' });
            await waitFor(async () => (await harness.probe.jobState(queue.name, 'completed-1')) === 'completed', { label: 'inspect completed' });
            return release;
        };

        it('C15: inspector.counts reports each state, and zeros for an unknown queue', async () => {
            const queue = uniqueQueue('c15');
            const { inspector } = harness.service;
            expect(await inspector.counts(uniqueQueue('c15-empty'))).toEqual({ waiting: 0, delayed: 0, active: 0, failed: 0, completed: 0 });

            await seedWaitingAndDelayed(queue);
            expect(await inspector.counts(queue)).toEqual({ waiting: 1, delayed: 1, active: 0, failed: 0, completed: 0 });

            const release = await startConsumer(queue);
            expect(await inspector.counts(queue)).toEqual({ waiting: 0, delayed: 1, active: 1, failed: 1, completed: 1 });
            release();
        });

        it('C16: inspector.getJob finds a job in any state, null for an unknown id, payload only when asked', async () => {
            const queue = uniqueQueue('c16');
            const { inspector } = harness.service;
            const before = Date.now();
            await seedWaitingAndDelayed(queue);

            const waiting = await inspector.getJob(queue, 'waiting-1');
            expect(waiting).toMatchObject({ id: 'waiting-1', name: 'work', state: 'waiting', attemptsMade: 0 });
            expect(waiting?.waitingSince).toBeGreaterThanOrEqual(before - 1_000);
            expect(waiting?.waitingSince).toBeLessThanOrEqual(Date.now() + 1_000);
            expect(waiting?.enqueuedAt).toBeGreaterThanOrEqual(before - 1_000);
            expect(waiting).not.toHaveProperty('payload');

            const delayed = await inspector.getJob(queue, 'delayed-1');
            expect(delayed).toMatchObject({ id: 'delayed-1', state: 'delayed' });
            expect(Math.abs((delayed?.dueAt ?? 0) - (before + 60_000))).toBeLessThan(5_000);

            const release = await startConsumer(queue);
            expect(await inspector.getJob(queue, 'waiting-1')).toMatchObject({ state: 'active' });
            const failed = await inspector.getJob(queue, 'failed-1');
            expect(failed).toMatchObject({ state: 'failed', failedReason: expect.stringContaining('inspect failure') });
            expect(failed?.finishedAt).toBeGreaterThanOrEqual(before - 1_000);
            const completed = await inspector.getJob(queue, 'completed-1');
            expect(completed).toMatchObject({ state: 'completed', attemptsMade: 1 });
            expect(completed?.finishedAt).toBeGreaterThanOrEqual(before - 1_000);

            expect(await inspector.getJob(queue, 'no-such-job')).toBeNull();
            expect(await inspector.getJob(queue, 'delayed-1', { withPayload: true })).toMatchObject({ payload: { n: 2 } });
            expect(await inspector.getJob(queue, 'delayed-1', { withPayload: false })).not.toHaveProperty('payload');
            release();
        });

        it('C17: inspector.listJobs filters by state, orders oldest-first / newest-first, honours limit and withPayload', async () => {
            const queue = uniqueQueue('c17');
            const { producer, inspector } = harness.service;
            for (const n of [1, 2, 3]) {
                await producer.enqueue(queue, 'work', { n: 100 + n }, { jobId: `w${n}` });
                await sleep(15);
            }
            await producer.enqueue(queue, 'work', { n: 201 }, { jobId: 'd-late', delayMs: 90_000 });
            await producer.enqueue(queue, 'work', { n: 202 }, { jobId: 'd-soon', delayMs: 30_000 });

            expect((await inspector.listJobs(queue, 'waiting')).map((job) => job.id)).toEqual(['w1', 'w2', 'w3']);
            expect((await inspector.listJobs(queue, 'waiting', { limit: 2 })).map((job) => job.id)).toEqual(['w1', 'w2']);
            expect((await inspector.listJobs(queue, 'delayed')).map((job) => job.id)).toEqual(['d-soon', 'd-late']);
            expect((await inspector.listJobs(queue, ['waiting', 'delayed'], { limit: 1 })).map((job) => job.id)).toEqual(['w1', 'd-soon']);
            expect(await inspector.listJobs(queue, 'active')).toEqual([]);
            expect(await inspector.listJobs(queue, 'failed')).toEqual([]);
            for (const job of await inspector.listJobs(queue, 'waiting')) expect(job).not.toHaveProperty('payload');
            const withPayload = await inspector.listJobs(queue, 'waiting', { limit: 1, withPayload: true });
            expect(withPayload).toMatchObject([{ id: 'w1', payload: { n: 101 } }]);
            const delayed = await inspector.listJobs(queue, 'delayed');
            expect(delayed.every((job) => typeof job.dueAt === 'number')).toBe(true);

            // Finished jobs, newest first.
            const finished = uniqueQueue('c17-done');
            await producer.enqueue(finished, 'work', { n: 1 }, { jobId: 'done-1', removeOnComplete: false });
            await producer.enqueue(finished, 'work', { n: 2 }, { jobId: 'bad-1', removeOnFail: false });
            await producer.enqueue(finished, 'work', { n: 3 }, { jobId: 'done-2', removeOnComplete: false, delayMs: 60 });
            harness.service.consumer.consume(
                finished,
                handlersWith(async (job) => {
                    if (job.payload.n === 2) throw new UnrecoverableJobError('nope');
                }),
            );
            await waitFor(async () => (await harness.probe.jobState(finished.name, 'done-2')) === 'completed', { label: 'C17 done-2' });
            expect((await inspector.listJobs(finished, 'completed')).map((job) => job.id)).toEqual(['done-2', 'done-1']);
            expect((await inspector.listJobs(finished, 'completed', { limit: 1 })).map((job) => job.id)).toEqual(['done-2']);
            expect((await inspector.listJobs(finished, 'failed')).map((job) => job.id)).toEqual(['bad-1']);
        });

        it('C14: one consumer per queue; close aborts and waits; isRunning; pause/resume; enqueue after producer close rejects', async () => {
            const queue = uniqueQueue('c14');
            const { consumer, producer } = harness.service;
            let release!: () => void;
            let seenSignal: AbortSignal | undefined;
            let finished = false;
            const handle = consumer.consume(
                queue,
                handlersWith(async (job) => {
                    seenSignal = job.signal;
                    await new Promise<void>((resolve) => (release = resolve));
                    finished = true;
                }),
            );
            expect(() => consumer.consume(queue, handlersWith(noop))).toThrow(ConsumerAlreadyRunningError);
            expect(handle.isRunning()).toBe(true);

            await producer.enqueue(queue, 'work', { n: 1 });
            await waitFor(() => seenSignal !== undefined, { label: 'C14 running job' });
            const closing = handle.close();
            await waitFor(() => seenSignal!.aborted, { label: 'C14 abort' });
            expect(finished).toBe(false);
            release();
            await closing;
            expect(finished).toBe(true);
            expect(handle.isRunning()).toBe(false);

            const work = vi.fn(noop);
            const again = consumer.consume(queue, handlersWith(work));
            await again.pause();
            expect(again.isRunning()).toBe(false);
            await producer.enqueue(queue, 'work', { n: 2 });
            await sleep(200);
            expect(work).not.toHaveBeenCalled();
            await again.resume();
            await waitFor(() => work.mock.calls.length === 1, { label: 'C14 resumed job' });
            await again.close();

            await producer.close();
            await expect(producer.enqueue(queue, 'work', { n: 3 })).rejects.toThrow();
        });
    });
}
