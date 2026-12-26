import type { EnqueueOptions, RetentionPolicy, ScheduleJobOptions, ScheduleRepeat } from '../../ports';

/**
 * The state one in-memory message service shares between its producer, consumer, scheduler,
 * admin and inspector (the factory builds one store per service for `driver: 'memory'`).
 *
 * Limits, on purpose (it is for tests and local runs, never production; `messagingDriver` stays
 * `'bullmq'`):
 * - single process only: nothing is persisted and nothing crosses processes
 * - `cron` schedules are recorded but never fire; `everyMs` schedules run on `setInterval`, cleared
 *   by the scheduler's `close()`
 * - `rateLimit` is recorded only
 * - `deduplication.ttl`, `extend` and `replace` are recorded only (unfinished-job deduplication by `id` is enforced)
 * - `priority` orders waiting jobs (lower first, unset first of all), then FIFO
 * - `removeOnComplete` / `removeOnFail` keep at most N finished jobs (`true` keeps none)
 * - `attempts` / `backoff` are honoured with timers: `fixed` waits `delayMs`, `exponential` waits
 *   `delayMs × 2^(attempt-1)`
 * - global concurrency is enforced as `min(local, global)`
 */

export type InMemoryJobState = 'waiting' | 'delayed' | 'active' | 'completed' | 'failed';

/**
 * A job's options as the store keeps them. Shaped like BullMQ's job options on purpose, so the
 * shared job-trace helpers (`enqueueJob`, `jobTraceId`, `runJobWithLogs`) read them unchanged.
 */
export type StoredJobOptions = {
    jobId?: string;
    delay?: number;
    attempts?: number;
    backoff?: { type: 'fixed' | 'exponential'; delay: number };
    priority?: number;
    deduplication?: { id: string; ttl?: number; extend?: boolean; replace?: boolean };
    removeOnComplete?: RetentionPolicy;
    removeOnFail?: RetentionPolicy;
    telemetry?: { metadata?: string; omitContext?: boolean };
};

export type StoredJob = {
    readonly id: string;
    readonly queue: string;
    readonly name: string;
    readonly data: unknown;
    readonly opts: StoredJobOptions;
    readonly timestamp: number;
    /** Insertion order, for FIFO among equal priorities. */
    readonly seq: number;
    state: InMemoryJobState;
    attemptsMade: number;
    /** When the job becomes runnable, set when it is delayed. */
    dueAt?: number;
    /** When the job (re)entered the waiting set. */
    waitingSince?: number;
    /** When the job completed or failed. */
    finishedAt?: number;
    returnvalue?: unknown;
    failedReason?: string;
    timer?: ReturnType<typeof setTimeout>;
};

export type StoredSchedule = {
    repeat: ScheduleRepeat;
    name: string;
    payload?: unknown;
    options?: ScheduleJobOptions;
    timer?: ReturnType<typeof setInterval>;
};

type QueueRecord = {
    jobs: Map<string, StoredJob>;
    globalConcurrency?: number;
    schedules: Map<string, StoredSchedule>;
    /** Called when a job of this queue becomes runnable; set by the queue's running consumer. */
    wake?: () => void;
};

/** Driver-neutral enqueue options → the stored shape. Unset fields stay unset. */
export function toStoredJobOptions(options: Omit<EnqueueOptions, 'trace'> = {}): StoredJobOptions {
    const opts: StoredJobOptions = {};
    if (options.jobId !== undefined) opts.jobId = options.jobId;
    if (options.delayMs !== undefined) opts.delay = options.delayMs;
    if (options.attempts !== undefined) opts.attempts = options.attempts;
    if (options.backoff !== undefined) opts.backoff = { type: options.backoff.type, delay: options.backoff.delayMs };
    if (options.priority !== undefined) opts.priority = options.priority;
    if (options.deduplication !== undefined) {
        opts.deduplication = {
            id: options.deduplication.id,
            ...(options.deduplication.ttlMs !== undefined ? { ttl: options.deduplication.ttlMs } : {}),
            ...(options.deduplication.extend !== undefined ? { extend: options.deduplication.extend } : {}),
            ...(options.deduplication.replace !== undefined ? { replace: options.deduplication.replace } : {}),
        };
    } else if (options.deduplicationId !== undefined) {
        opts.deduplication = { id: options.deduplicationId };
    }
    if (options.removeOnComplete !== undefined) opts.removeOnComplete = options.removeOnComplete;
    if (options.removeOnFail !== undefined) opts.removeOnFail = options.removeOnFail;
    return opts;
}

const UNFINISHED: ReadonlySet<InMemoryJobState> = new Set(['waiting', 'delayed', 'active']);

export class InMemoryStore {
    private readonly queues = new Map<string, QueueRecord>();
    private seq = 0;
    private lastId = 0;
    /** Test hook: while set, consumers' `ping` rejects as if the connection were lost. */
    broken = false;

    private record(queue: string): QueueRecord {
        let record = this.queues.get(queue);
        if (!record) {
            record = { jobs: new Map(), schedules: new Map() };
            this.queues.set(queue, record);
        }
        return record;
    }

    /**
     * Adds a job, or returns the existing one that absorbs it: the same `jobId` while that job
     * exists, or the same deduplication id while a job carrying it is unfinished.
     */
    add(queue: string, name: string, data: unknown, opts: StoredJobOptions): StoredJob {
        const record = this.record(queue);
        if (opts.jobId !== undefined) {
            const existing = record.jobs.get(opts.jobId);
            if (existing) return existing;
        }
        if (opts.deduplication?.id !== undefined) {
            for (const job of record.jobs.values()) {
                if (job.opts.deduplication?.id === opts.deduplication.id && UNFINISHED.has(job.state)) return job;
            }
        }
        const job: StoredJob = {
            id: opts.jobId ?? String(++this.lastId),
            queue,
            name,
            data,
            opts,
            timestamp: Date.now(),
            seq: ++this.seq,
            state: 'waiting',
            attemptsMade: 0,
            waitingSince: Date.now(),
        };
        record.jobs.set(job.id, job);
        if (opts.delay && opts.delay > 0) this.delay(job, opts.delay);
        else record.wake?.();
        return job;
    }

    /** Parks `job` in `delayed` for `ms`, then makes it runnable again. */
    delay(job: StoredJob, ms: number): void {
        job.state = 'delayed';
        job.dueAt = Date.now() + ms;
        if (job.timer) clearTimeout(job.timer);
        job.timer = setTimeout(() => {
            job.timer = undefined;
            if (job.state !== 'delayed') return;
            job.state = 'waiting';
            job.waitingSince = Date.now();
            this.queues.get(job.queue)?.wake?.();
        }, ms);
        // A pending delay never keeps the process alive on its own.
        job.timer.unref?.();
    }

    /** The next runnable job of `queue` (lower priority first, unset first of all, then FIFO), marked active. */
    takeNext(queue: string): StoredJob | undefined {
        let next: StoredJob | undefined;
        for (const job of this.record(queue).jobs.values()) {
            if (job.state !== 'waiting') continue;
            if (!next) {
                next = job;
                continue;
            }
            const a = job.opts.priority ?? 0;
            const b = next.opts.priority ?? 0;
            if (a < b || (a === b && job.seq < next.seq)) next = job;
        }
        if (next) next.state = 'active';
        return next;
    }

    /** Puts a job back to waiting (an active job whose consumer could not finish it). */
    requeue(job: StoredJob): void {
        job.state = 'waiting';
        job.waitingSince = Date.now();
        this.queues.get(job.queue)?.wake?.();
    }

    complete(job: StoredJob, result: unknown): void {
        job.state = 'completed';
        job.finishedAt = Date.now();
        job.returnvalue = result;
        this.retain(job.queue, 'completed', job.opts.removeOnComplete);
    }

    fail(job: StoredJob, reason: string): void {
        job.state = 'failed';
        job.finishedAt = Date.now();
        job.failedReason = reason;
        this.retain(job.queue, 'failed', job.opts.removeOnFail);
    }

    /** Keeps at most N finished jobs in `state` (`true` keeps none, `false`/unset keeps all). */
    private retain(queue: string, state: 'completed' | 'failed', policy: RetentionPolicy | undefined): void {
        if (policy === undefined || policy === false) return;
        const keep = policy === true ? 0 : Math.max(0, policy);
        const record = this.record(queue);
        const finished = [...record.jobs.values()].filter((job) => job.state === state).sort((a, b) => a.seq - b.seq);
        for (const job of finished.slice(0, Math.max(0, finished.length - keep))) record.jobs.delete(job.id);
    }

    getJob(queue: string, id: string): StoredJob | undefined {
        return this.queues.get(queue)?.jobs.get(id);
    }

    /** Every job the queue still holds, in insertion order. */
    jobsOf(queue: string): StoredJob[] {
        return [...(this.queues.get(queue)?.jobs.values() ?? [])];
    }

    setWake(queue: string, wake: (() => void) | undefined): void {
        this.record(queue).wake = wake;
    }

    getGlobalConcurrency(queue: string): number | undefined {
        return this.queues.get(queue)?.globalConcurrency;
    }

    setGlobalConcurrency(queue: string, limit: number | undefined): void {
        this.record(queue).globalConcurrency = limit;
        this.record(queue).wake?.();
    }

    schedules(queue: string): Map<string, StoredSchedule> {
        return this.record(queue).schedules;
    }

    /** Every schedule of every queue, for the scheduler's `close()`. */
    allSchedules(): StoredSchedule[] {
        return [...this.queues.values()].flatMap((record) => [...record.schedules.values()]);
    }
}
