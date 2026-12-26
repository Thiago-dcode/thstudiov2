/**
 * The BullMQ inspector with BullMQ stubbed (no Redis): state mapping, the `waitingSince` retry
 * heuristic, `dueAt` from the delayed set's score, the `error` listener and `close()`. The
 * Redis-backed behaviour is covered by `bullmq.contract.test.ts`.
 */
const state = vi.hoisted(() => ({
    queues: [] as any[],
    counts: {} as Record<string, number>,
    jobs: new Map<string, any>(),
    listed: [] as any[],
    zrange: [] as string[],
    zrangeError: undefined as Error | undefined,
    order: [] as string[],
}));

vi.mock('bullmq', () => ({
    Queue: vi.fn().mockImplementation(function (name: string, opts: any) {
        const queue = {
            name,
            opts,
            keys: { delayed: `bull:${name}:delayed` },
            backend: {
                client: Promise.resolve({
                    zrange: vi.fn(async () => {
                        if (state.zrangeError) throw state.zrangeError;
                        return state.zrange;
                    }),
                    zscore: vi.fn(async () => null),
                }),
            },
            on: vi.fn(),
            close: vi.fn(async () => undefined),
            getJobCounts: vi.fn(async () => state.counts),
            getJob: vi.fn(async (id: string) => {
                state.order.push('job');
                return state.jobs.get(id);
            }),
            getJobState: vi.fn(async (id: string) => {
                state.order.push('state');
                return state.jobs.get(id) ? await state.jobs.get(id).getState() : 'unknown';
            }),
            getJobs: vi.fn(async () => state.listed),
        };
        state.queues.push(queue);
        return queue;
    }),
}));

import { logBuffer } from '@repo/logging/config/logging';
import { defineQueue } from '../../../define-queue';
import { BullMqQueueInspector, DELAYED_SCORE_FACTOR, estimatedDueAt, pendingSince } from '../inspector';

const queue = defineQueue<{ work: { n: number } }>('inspect-stub');
const create = () => new BullMqQueueInspector({ connection: { url: 'redis://stub' } });

const job = (overrides: Record<string, unknown> = {}) => ({
    id: '1',
    name: 'work',
    data: { secret: 'payload' },
    timestamp: 1_000,
    delay: 0,
    attemptsMade: 0,
    getState: vi.fn(async () => 'wait'),
    ...overrides,
});

beforeEach(() => {
    state.queues.length = 0;
    state.counts = {};
    state.jobs.clear();
    state.listed = [];
    state.zrange = [];
    state.zrangeError = undefined;
    state.order = [];
});

describe('BullMqQueueInspector', () => {
    it('counts folds wait, prioritized and waiting-children into waiting', async () => {
        state.counts = { wait: 2, prioritized: 3, 'waiting-children': 1, delayed: 4, active: 5, failed: 6, completed: 7 };
        expect(await create().counts(queue)).toEqual({ waiting: 6, delayed: 4, active: 5, failed: 6, completed: 7 });
    });

    it('counts treats a missing type as zero', async () => {
        state.counts = { wait: 1 };
        expect(await create().counts(queue)).toEqual({ waiting: 1, delayed: 0, active: 0, failed: 0, completed: 0 });
    });

    it.each([
        ['wait', 'waiting'],
        ['waiting', 'waiting'],
        ['prioritized', 'waiting'],
        ['paused', 'waiting'],
        ['waiting-children', 'waiting'],
        ['active', 'active'],
        ['completed', 'completed'],
        ['failed', 'failed'],
    ])('getJob maps the BullMQ state %s to %s', async (bullState, expected) => {
        state.jobs.set('1', job({ getState: vi.fn(async () => bullState), finishedOn: 5_000 }));
        expect((await create().getJob(queue, '1'))?.state).toBe(expected);
    });

    it('getJob returns null for an unknown job and for a job that vanished (state unknown)', async () => {
        state.jobs.set('gone', job({ getState: vi.fn(async () => 'unknown') }));
        const inspector = create();
        expect(await inspector.getJob(queue, 'missing')).toBeNull();
        expect(await inspector.getJob(queue, 'gone')).toBeNull();
    });

    it('getJob reads the state before the job, and a job that finished in between is not shown as completed', async () => {
        // The state read says active; by the time the hash is read it has finished.
        state.jobs.set('1', job({ getState: vi.fn(async () => 'active'), finishedOn: 9_000, attemptsMade: 1 }));
        const inspected = await create().getJob(queue, '1');
        expect(state.order).toEqual(['state', 'job']);
        expect(inspected).toMatchObject({ state: 'active' });
        expect(inspected).not.toHaveProperty('finishedAt');
    });

    it('listJobs(waiting) asks for the same job types counts sums, waiting-children included', async () => {
        const inspector = create();
        await inspector.listJobs(queue, 'waiting');
        const bull = state.queues[0];
        expect(bull.getJobs.mock.calls[0][0]).toEqual(['wait', 'prioritized', 'waiting-children']);
    });

    it('getJob leaves the payload out unless asked', async () => {
        state.jobs.set('1', job());
        const inspector = create();
        expect(await inspector.getJob(queue, '1')).not.toHaveProperty('payload');
        expect(await inspector.getJob(queue, '1', { withPayload: true })).toMatchObject({ payload: { secret: 'payload' } });
    });

    it('waitingSince: a first enqueue waits since its timestamp, a delayed one since timestamp + delay', () => {
        expect(pendingSince({ timestamp: 1_000 })).toBe(1_000);
        expect(pendingSince({ timestamp: 1_000, delay: 500 })).toBe(1_500);
    });

    it('waitingSince: a retry re-enters at the last attempt start + backoff, not at creation', () => {
        expect(pendingSince({ timestamp: 1_000, processedOn: 50_000, delay: 2_000, attemptsMade: 1 })).toBe(52_000);
        // A stalled job moved back (no attempt counted) re-enters after processedOn, without the backoff.
        expect(pendingSince({ timestamp: 1_000, processedOn: 50_000, delay: 2_000, attemptsMade: 0 })).toBe(50_000);
    });

    it('dueAt comes from the delayed set score, exact for a retry', async () => {
        const due = 9_000_000;
        state.listed = [job({ id: 'd1', timestamp: 1_000, delay: 10, getState: undefined })];
        state.zrange = ['d1', String(due * DELAYED_SCORE_FACTOR + 7)];
        const [listed] = await create().listJobs(queue, 'delayed');
        expect(listed).toMatchObject({ id: 'd1', state: 'delayed', dueAt: due });
    });

    it('dueAt falls back to the hash estimate when the score cannot be read', async () => {
        state.zrangeError = new Error('no redis');
        state.listed = [job({ id: 'd1', timestamp: 1_000, delay: 4_000, processedOn: 2_000 })];
        const [listed] = await create().listJobs(queue, 'delayed');
        expect(listed.dueAt).toBe(estimatedDueAt({ timestamp: 1_000, delay: 4_000, processedOn: 2_000 }));
        expect(listed.dueAt).toBe(6_000);
    });

    it('getJob falls back to the hash estimate when the job left the delayed set between the reads', async () => {
        state.jobs.set('d1', job({ id: 'd1', timestamp: 1_000, delay: 4_000, getState: async () => 'delayed' }));
        const inspected = await create().getJob(queue, 'd1');
        expect(inspected?.dueAt).toBe(estimatedDueAt({ timestamp: 1_000, delay: 4_000 }));
        expect(inspected?.dueAt).toBeGreaterThan(0);
    });

    it('listJobs skips jobs removed between the id read and the hash read, and honours limit', async () => {
        state.listed = [job({ id: 'a', timestamp: 1 }), undefined, job({ id: 'b', timestamp: 2 }), job({ id: 'c', timestamp: 3 })];
        const jobs = await create().listJobs(queue, 'waiting', { limit: 2 });
        expect(jobs.map((j) => j.id)).toEqual(['a', 'b']);
    });

    it('lists finished jobs newest first with failedReason and finishedAt', async () => {
        state.listed = [
            job({ id: 'old', finishedOn: 10, failedReason: 'a' }),
            job({ id: 'new', finishedOn: 90, failedReason: 'b' }),
        ];
        const jobs = await create().listJobs(queue, 'failed');
        expect(jobs.map((j) => j.id)).toEqual(['new', 'old']);
        expect(jobs[0]).toMatchObject({ finishedAt: 90, failedReason: 'b' });
    });

    it('keeps one Queue per name, with an error listener that logs instead of crashing', async () => {
        const lines: any[] = [];
        vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
        const inspector = create();
        await inspector.counts(queue);
        await inspector.counts(queue);
        expect(state.queues).toHaveLength(1);
        const onError = state.queues[0].on.mock.calls.find(([event]: [string]) => event === 'error')?.[1];
        expect(onError).toBeTypeOf('function');
        expect(() => onError(new Error('connection lost'))).not.toThrow();
        expect(lines.some((entry) => entry.message === 'Queue connection error')).toBe(true);
        vi.restoreAllMocks();
    });

    it('close releases the queues, is safe twice, and rejects later use', async () => {
        const inspector = create();
        await inspector.counts(queue);
        await inspector.close();
        await inspector.close();
        expect(state.queues[0].close).toHaveBeenCalledTimes(1);
        await expect(inspector.counts(queue)).rejects.toThrow('closed');
    });
});
