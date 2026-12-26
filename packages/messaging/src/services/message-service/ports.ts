import type { LogTraceCarrier } from '../../utils/job-trace';

/**
 * The jobs of one queue: job name → payload. Write it as a `type` or an `interface`.
 * Payloads travel serialized as JSON: use plain data (no `Date`, `Map`, class instances, functions).
 */
export type JobMap = object;

declare const JOBS: unique symbol;

/**
 * A typed handle on one queue, made with `defineQueue<Jobs>(name)` by the domain that owns it.
 * The producer and the consumer import the same handle, so both sides share one contract and no
 * central registry knows every queue. `Jobs` exists only at compile time.
 */
export interface QueueDefinition<J extends JobMap> {
    readonly name: string;
    /** Phantom: carries `J` for the compiler, never set at runtime. */
    readonly [JOBS]?: J;
}

/** The jobs of a queue definition. */
export type JobsOf<D> = D extends QueueDefinition<infer J> ? J : never;

/** The job names of a queue. */
export type JobName<J extends JobMap> = keyof J & string;

/**
 * `[name, payload, options?]` with each name tied to its own payload. Distributes over `N`, so a
 * name typed as a union (`'a' | 'b'`) needs a payload valid for the name it really is, not a mix.
 */
export type EnqueueArgs<J extends JobMap, N extends JobName<J>> = N extends unknown
    ? [name: N, payload: J[N], options?: EnqueueOptions]
    : never;

export type MessageServiceDriverType = 'bullmq' | 'memory';

/** How a failed attempt waits before the next one. */
export type RetryBackoff = {
    type: 'fixed' | 'exponential';
    /** Base delay in milliseconds. */
    delayMs: number;
};

/** `true` removes the job, a number keeps that many of the latest ones, `false` keeps all. */
export type RetentionPolicy = boolean | number;

/**
 * Deduplication policy.
 * - `id` alone: absorbs further enqueues while a job with this id is unfinished.
 * - `ttlMs`: throttle window — absorbs enqueues for `ttlMs` ms even after the job finishes.
 * - `extend` / `replace` (with `ttlMs` and `delayMs`): debounce — each trigger resets the timer
 *   and replaces the delayed job's payload.
 */
export type DeduplicationOptions = {
    id: string;
    ttlMs?: number;
    extend?: boolean;
    replace?: boolean;
};

/** Driver-neutral enqueue options. Every field is optional; the driver's defaults apply. */
export type EnqueueOptions = {
    /** Explicit job id. A second enqueue with the same id while the first one exists is ignored. */
    jobId?: string;
    /** Wait this long before the job becomes runnable. */
    delayMs?: number;
    /** Total attempts, first one included. */
    attempts?: number;
    backoff?: RetryBackoff;
    /** Lower runs first. `0`/unset means no priority. */
    priority?: number;
    /**
     * While a job with this id exists and is not finished (waiting, delayed or active), further
     * enqueues with it are absorbed and return that job.
     */
    deduplicationId?: string;
    /** Rich deduplication (throttle with `ttlMs`, or debounce with `ttlMs` + `extend` + `replace`). */
    deduplication?: DeduplicationOptions;
    removeOnComplete?: RetentionPolicy;
    removeOnFail?: RetentionPolicy;
    /** The caller's trace carrier (`requestService.traceCarrier()`, `workerTraceCarrier(job)`). */
    trace?: LogTraceCarrier;
};

/** One entry of `enqueueBulk`: name and payload stay paired, so each payload matches its job name. */
export type BulkJob<Jobs extends JobMap> = {
    [N in keyof Jobs & string]: {
        name: N;
        payload: Jobs[N];
        options?: Omit<EnqueueOptions, 'trace'>;
    };
}[keyof Jobs & string];

/** What an enqueue returns. Never the driver's own job object. */
export type EnqueuedJob<N extends string = string> = {
    /** The job id, or `null` when the driver did not give one. */
    id: string | null;
    queue: string;
    name: N;
};

/** Progress a handler can report: a percentage or a small plain object. */
export type JobProgress = number | Record<string, unknown>;

/** The job a handler receives. Read-only data plus the few actions a handler may take. */
export interface MessageJob<N extends string = string, P = unknown> {
    readonly id: string | null;
    readonly queue: string;
    readonly name: N;
    readonly payload: Readonly<P>;
    /** The attempt running now, starting at 1. */
    readonly attempt: number;
    readonly maxAttempts: number;
    /** Whether this attempt is the last one: a failure now is permanent. */
    readonly isFinalAttempt: boolean;
    /** The trace id of whoever enqueued the job, or `null`. */
    readonly traceId: string | null;
    /** When the job was enqueued (epoch ms). */
    readonly enqueuedAt: number;
    /** Aborted when the consumer is closing. Long handlers should honour it. */
    readonly signal: AbortSignal | undefined;
    updateProgress(progress: JobProgress): Promise<void>;
}

/**
 * The handler of one job. Throwing fails the attempt; throw `UnrecoverableJobError` to skip retries,
 * `DeferJobError` to run it again later without consuming the attempt.
 *
 * The resolved value is the job's result (readable by whoever waits on the job): JSON-serialisable
 * plain data, `undefined` for none. A `void` handler is fine.
 */
export type JobHandler<N extends string, P> = (job: MessageJob<N, P>) => Promise<unknown>;

/**
 * One handler per job of the queue. The map is exhaustive: a contract that gains a job fails to
 * compile until its handler exists.
 */
export type JobHandlers<J extends JobMap> = {
    [N in JobName<J>]: JobHandler<N, J[N]>;
};

export type ConsumerOptions = {
    /** Jobs run in parallel by this consumer. Default 1. */
    concurrency?: number;
    /** At most `max` jobs per `durationMs` across every consumer of the queue. */
    rateLimit?: { max: number; durationMs: number };
    /** Start taking jobs right away (default) or wait for `handle.resume()`. */
    autoStart?: boolean;
    /**
     * How long a running job's lock lasts before it must be renewed (ms). Long jobs whose event loop
     * can stall (ffmpeg, image work) need more than the driver default. BullMQ: `lockDuration`.
     */
    lockDurationMs?: number;
    /** How often stalled jobs (lock expired) are looked for (ms). BullMQ: `stalledInterval`. */
    stalledIntervalMs?: number;
    /**
     * The trace carrier for the job lifecycle lines. A function is called per job (also for the
     * permanent-failure line), which is how a host app keeps its own per-job log context (its
     * service name, the job's queue/attempt) on those lines. A plain carrier is used for every job.
     */
    trace?: LogTraceCarrier | ((job: MessageJob) => LogTraceCarrier);
    /**
     * Write the per-attempt lifecycle lines ("Job started", "Job completed", "Job attempt failed",
     * "Job deferred"). Default `true`. Turn off for a high-frequency housekeeping queue. The
     * permanent-failure line is always written.
     */
    lifecycleLogs?: boolean;
    /**
     * What a job whose name has no handler does. `'fail'` (default): fails now, skipping its
     * remaining attempts (a producer on a newer contract). `'retry'`: fails the attempt normally, so
     * it is retried per its own `attempts`/`backoff` (a rolling deploy may bring the handler).
     */
    unknownJobs?: 'fail' | 'retry';
};

/** A running consumer of one queue. */
export interface ConsumerHandle {
    readonly queue: string;
    isRunning(): boolean;
    /** Stop taking new jobs; running ones finish. */
    pause(): Promise<void>;
    /** Start (after `autoStart: false`) or un-pause. */
    resume(): Promise<void>;
    /** Stop taking jobs, abort the running ones' `signal`, wait for them, release the connection. */
    close(): Promise<void>;
    /**
     * Resolves only when the consumer can actually take jobs: a real round trip on its own
     * connection, and (BullMQ) its blocking connection ready too, since commands can answer while
     * the connection that waits for jobs is down. Rejects when either is not usable or the handle
     * is closed. A reconnect in progress may reject, so probe again before acting on one failure.
     * There is no timeout of its own: the caller bounds it. Whether the consumer is running or paused is `isRunning()`.
     */
    ping(): Promise<void>;
}

/** Sends jobs. Depend on this, never on a driver. */
export interface JobProducer {
    enqueue<J extends JobMap, N extends JobName<J>>(
        queue: QueueDefinition<J>,
        ...args: EnqueueArgs<J, N>
    ): Promise<EnqueuedJob<N>>;

    /** Many jobs of one queue in one round trip. */
    enqueueBulk<J extends JobMap>(
        queue: QueueDefinition<J>,
        jobs: readonly BulkJob<J>[],
        options?: { trace?: LogTraceCarrier },
    ): Promise<EnqueuedJob<JobName<J>>[]>;

    /** Release every connection the producer opened. */
    close(): Promise<void>;
}

/** Runs jobs. Depend on this, never on a driver. */
export interface JobConsumer {
    /** Start consuming `queue`. One consumer per queue name; a second call for the same queue throws. */
    consume<J extends JobMap>(queue: QueueDefinition<J>, handlers: JobHandlers<J>, options?: ConsumerOptions): ConsumerHandle;

    /** Close every consumer it started. */
    close(): Promise<void>;
}

/** How often a schedule produces its job: a cron pattern (optionally in a time zone) or a fixed interval. */
export type ScheduleRepeat = { cron: string; tz?: string } | { everyMs: number };

/** The options a scheduled job is created with. */
export type ScheduleJobOptions = Pick<EnqueueOptions, 'attempts' | 'backoff' | 'priority' | 'removeOnComplete' | 'removeOnFail'>;

/** Produces jobs on a schedule. Depend on this, never on a driver. */
export interface JobScheduler {
    /**
     * Creates or replaces the schedule `scheduleId` of `queue`: idempotent, a second call replaces
     * the first and never adds a second schedule. Throws `RangeError` for an empty id or cron, or an
     * `everyMs` that is not a positive integer.
     */
    upsertSchedule<J extends JobMap, N extends JobName<J>>(
        queue: QueueDefinition<J>,
        scheduleId: string,
        repeat: ScheduleRepeat,
        job: { name: N; payload?: J[N]; options?: ScheduleJobOptions },
    ): Promise<void>;

    /** Release every connection the scheduler opened. */
    close(): Promise<void>;
}

/** Queue-wide settings shared by every consumer of a queue. Depend on this, never on a driver. */
export interface QueueAdmin {
    /**
     * Sets the fleet-wide concurrency of `queue` (a positive integer) or clears it (`undefined`).
     * Idempotent. Anything else throws `RangeError`.
     */
    setGlobalConcurrency(queue: QueueDefinition<JobMap>, limit: number | undefined): Promise<void>;

    /** Release every connection the admin opened. */
    close(): Promise<void>;
}

/** Where a job is in its life, in driver-neutral terms. */
export type QueueJobState = 'waiting' | 'delayed' | 'active' | 'completed' | 'failed';

/** How many jobs of a queue sit in each state. */
export type QueueCounts = Record<QueueJobState, number>;

/** A read-only view of one job, for health checks and housekeeping. Never the driver's job object. */
export type InspectedJob = {
    id: string;
    name: string;
    state: QueueJobState;
    /** When the job was first enqueued (epoch ms). */
    enqueuedAt: number;
    attemptsMade: number;
    /** `waiting` jobs: when it (re)entered the waiting set (epoch ms). */
    waitingSince?: number;
    /** `delayed` jobs: when it becomes runnable (epoch ms), exact where the driver can say. */
    dueAt?: number;
    /** `completed` and `failed` jobs: when the last attempt finished (epoch ms). */
    finishedAt?: number;
    /** `failed` jobs. */
    failedReason?: string;
    /** Only with `{ withPayload: true }`. May hold personal data: never log it. */
    payload?: unknown;
};

/**
 * Looks at the jobs of a queue without consuming them. Depend on this, never on a driver.
 * Payloads are left out unless asked for, so a health check never reads customer data.
 */
export interface QueueInspector {
    /** Jobs per state. Jobs the driver holds back (paused, waiting for children) count as `waiting`. */
    counts(queue: QueueDefinition<JobMap>): Promise<QueueCounts>;

    /** One job by id, in any state, or `null` when the queue has no such job. */
    getJob(queue: QueueDefinition<JobMap>, jobId: string, options?: { withPayload?: boolean }): Promise<InspectedJob | null>;

    /**
     * Jobs in the given states. Oldest first for `waiting` (by `waitingSince`) and `delayed` (by
     * `dueAt`), newest first for `failed` and `completed` (by `finishedAt`); `active` in no set
     * order. States are listed one after the other in the order given, each ordered as above.
     * `limit` applies per state.
     */
    listJobs(
        queue: QueueDefinition<JobMap>,
        states: QueueJobState | readonly QueueJobState[],
        options?: { limit?: number; withPayload?: boolean },
    ): Promise<InspectedJob[]>;

    /** Release every connection the inspector opened. */
    close(): Promise<void>;
}

/** The five ports of the message service, from `FactoryMessageService.create`. */
export type MessageService = {
    producer: JobProducer;
    consumer: JobConsumer;
    scheduler: JobScheduler;
    admin: QueueAdmin;
    inspector: QueueInspector;
};
