import { UnrecoverableError, Worker, type Job } from 'bullmq';
import { logService } from '@repo/logging/config/logging';
import {
    isFinalAttempt,
    jobTraceId,
    logPermanentJobFailure,
    runJobWithLogs,
    type LogTraceCarrier,
} from '../../../../utils/job-trace';
import { ConsumerAlreadyRunningError, UnrecoverableJobError, isDeferJobError } from '../../errors';
import type {
    ConsumerHandle,
    ConsumerOptions,
    JobConsumer,
    JobHandler,
    JobHandlers,
    JobMap,
    JobName,
    MessageJob,
    QueueDefinition,
} from '../../ports';
import { bullMqConnectionOptions, type BullMqConnectionConfig } from './config';
import { deferBullMqJob } from './defer';
import { toJobId } from './options';

/**
 * Built on first use, not at import. Kept lazy from when `config/logging` reached `QueueHelper`
 * (critical alert mail) and so this driver, before `logService` existed; the sink port broke that cycle.
 */
let queueLogger: ReturnType<typeof logService.lib> | undefined;
const queueLog = () => (queueLogger ??= logService.lib({ defaultOptions: { channel: 'queue' } }));
const ERROR_MESSAGE_MAX_LENGTH = 300;
/** A key that never exists: `ping` reads it to prove Redis answers, without touching any data. */
const HEALTH_PROBE_KEY = 'message-service:health-probe';

/**
 * What Redis hands back: a name and data the contract does not guarantee (an older or newer
 * producer). `dispatch` narrows it to the contract.
 */
type RawJob = Job<unknown, unknown, string>;
type RawWorker = Worker<unknown, unknown, string>;

/** Aborts the running jobs' `signal` (BullMQ's `close` alone never does), then waits for them. */
async function stopWorker(worker: RawWorker): Promise<void> {
    worker.cancelAllJobs('consumer closing');
    await worker.close();
}

/** The driver-neutral view of a BullMQ job handed to a handler. */
export function toMessageJob<N extends string, P>(
    queue: string,
    job: Job<P, unknown, N>,
    signal: AbortSignal | undefined,
): MessageJob<N, P> {
    return {
        id: toJobId(job.id),
        queue,
        name: job.name,
        payload: job.data,
        attempt: (job.attemptsMade ?? 0) + 1,
        maxAttempts: Math.max(1, job.opts?.attempts ?? 1),
        isFinalAttempt: isFinalAttempt(job),
        traceId: jobTraceId(job),
        enqueuedAt: job.timestamp,
        signal,
        updateProgress: (progress) => job.updateProgress(progress),
    };
}

/** The carrier for one job: `options.trace` called per job when it is a function. */
function resolveTrace(trace: ConsumerOptions['trace'], queue: string, job: RawJob | undefined): LogTraceCarrier {
    if (typeof trace !== 'function') return trace ?? {};
    return job ? trace(toMessageJob(queue, job, undefined)) : {};
}

/**
 * BullMQ consumer: one `Worker` per queue. A job is routed to the handler of its name, and the
 * handler's resolved value is the job's `returnvalue`. Lifecycle lines (started / completed / retry /
 * deferred) come from `runJobWithLogs`, the permanent failure from `logPermanentJobFailure`, so
 * handlers never log those themselves.
 */
export class BullMqConsumer implements JobConsumer {
    private readonly workers = new Map<string, RawWorker>();

    constructor(private readonly config: Omit<BullMqConnectionConfig, 'defaultEnqueueOptions'>) {}

    consume<J extends JobMap>(
        definition: QueueDefinition<J>,
        handlers: JobHandlers<J>,
        options: ConsumerOptions = {},
    ): ConsumerHandle {
        const queue = definition.name;
        if (this.workers.has(queue)) throw new ConsumerAlreadyRunningError(queue);

        const unknownJobs = options.unknownJobs ?? 'fail';
        const worker: RawWorker = new Worker<unknown, unknown, string>(
            queue,
            // Returned so BullMQ stores the handler's result as the job's `returnvalue`.
            async (job, token, signal) =>
                runJobWithLogs(job, () => this.dispatch(queue, handlers, job, token, signal, unknownJobs), {
                    lifecycle: options.lifecycleLogs ?? true,
                    log: resolveTrace(options.trace, queue, job),
                }),
            {
                ...bullMqConnectionOptions(this.config),
                concurrency: options.concurrency ?? 1,
                autorun: options.autoStart ?? true,
                ...(options.lockDurationMs !== undefined ? { lockDuration: options.lockDurationMs } : {}),
                ...(options.stalledIntervalMs !== undefined ? { stalledInterval: options.stalledIntervalMs } : {}),
                ...(options.rateLimit
                    ? { limiter: { max: options.rateLimit.max, duration: options.rateLimit.durationMs } }
                    : {}),
            },
        );

        // Always written, `lifecycleLogs` or not: a job that will never run again must be seen.
        worker.on('failed', (job, error, prev) => {
            void logPermanentJobFailure(job, error, prev, resolveTrace(options.trace, queue, job));
        });
        // Without a listener an `error` event (Redis down) would crash the process.
        worker.on('error', (error) => {
            queueLog().error('Queue consumer error', {
                queue,
                error_name: error.name,
                error_message: error.message.slice(0, ERROR_MESSAGE_MAX_LENGTH),
                operation: 'job',
            });
        });

        this.workers.set(queue, worker);
        let closed = false;
        // BullMQ's `isRunning()` stays true while paused; the port means "taking jobs".
        let paused = false;

        return {
            queue,
            isRunning: () => !closed && !paused && worker.isRunning(),
            pause: async () => {
                paused = true;
                await worker.pause();
            },
            // Starts an `autoStart: false` worker and un-pauses a paused one (after `pause()` the
            // run loop has ended, so `run()` would return at once and leave it stopped).
            resume: async () => {
                paused = false;
                await worker.resume();
            },
            close: async () => {
                closed = true;
                await stopWorker(worker);
                // Released only once the old worker is gone: no two workers of one queue overlap.
                if (this.workers.get(queue) === worker) this.workers.delete(queue);
            },
            ping: async () => {
                if (closed) throw new Error(`Consumer of queue "${queue}" is closed`);
                // The worker's own connection, not a side channel. `status` alone is not enough: it
                // stays 'ready' while the socket is open, so a frozen Redis still reads 'ready'. The
                // read proves Redis actually answers.
                const client = await worker.backend.client;
                if (client.status !== 'ready') throw new Error(`redis connection is "${client.status}"`);
                await client.get(HEALTH_PROBE_KEY);
                // The blocking connection is what waits for jobs. Commands can answer while it is
                // down, leaving the consumer deaf: a job would sit waiting with nothing logged. A
                // reconnect in progress rejects too: callers tolerate a brief one by probing again
                // (the api watchdog needs several failing ticks). Before the first connect the
                // getter waits, bounded by the caller's own timeout. Absent until the worker has started
                // (and while it is paused or closed, which `isRunning` already reports).
                const blocking = worker.backend.blockingClient;
                if (blocking) {
                    const blockingClient = await blocking;
                    if (blockingClient.status !== 'ready') {
                        throw new Error(`blocking redis connection is "${blockingClient.status}"`);
                    }
                }
            },
        };
    }

    async close(): Promise<void> {
        const workers = [...this.workers.values()];
        await Promise.all(workers.map(stopWorker));
        this.workers.clear();
    }

    private async dispatch<J extends JobMap>(
        queue: string,
        handlers: JobHandlers<J>,
        job: RawJob,
        token: string | undefined,
        signal: AbortSignal | undefined,
        unknownJobs: 'fail' | 'retry',
    ): Promise<unknown> {
        // Own-property lookup only: a job named `constructor` or `toString` must not reach the prototype.
        if (!Object.hasOwn(handlers, job.name)) {
            if (unknownJobs === 'retry') {
                // Retried per the job's own attempts: a rolling deploy may bring the handler.
                throw new Error(`Job name "${job.name}" not recognized for queue "${queue}"`);
            }
            // A producer on a newer contract than this consumer: retrying will not help.
            throw new UnrecoverableError(`No handler for job "${job.name}" on queue "${queue}"`);
        }
        type Name = JobName<J>;
        const name = job.name as Name;
        const handler = handlers[name] as JobHandler<Name, J[Name]>;
        // The payload is trusted to match its name: the producer side is type-checked.
        const typedJob = job as unknown as Job<J[Name], unknown, Name>;
        try {
            return await handler(toMessageJob(queue, typedJob, signal));
        } catch (error) {
            if (error instanceof UnrecoverableJobError) {
                throw new UnrecoverableError(error.message);
            }
            // Back to delayed without consuming the attempt; `DelayedError` skips the `failed` event.
            if (isDeferJobError(error)) await deferBullMqJob(job, token, error.delayMs);
            throw error;
        }
    }
}
