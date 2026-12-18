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
import type { InMemoryStore, StoredJob } from './store';

/**
 * The error names the shared lifecycle helpers already understand: `runJobWithLogs` writes "Job
 * deferred" for `DelayedError` and no "attempt failed" for `UnrecoverableError`, and
 * `logPermanentJobFailure` treats `UnrecoverableError` as permanent. Same names as BullMQ's, so the
 * lines match; the classes are local, so this adapter never loads BullMQ.
 */
class DelayedError extends Error {
    override readonly name = 'DelayedError';
}
class UnrecoverableError extends Error {
    override readonly name = 'UnrecoverableError';
}

/** The fields the job-trace helpers read, from a stored job. */
const runnable = (job: StoredJob) => ({
    id: job.id,
    name: job.name,
    queueName: job.queue,
    attemptsMade: job.attemptsMade,
    opts: job.opts as never,
});

function toMessageJob(job: StoredJob, signal: AbortSignal | undefined): MessageJob {
    const shape = runnable(job);
    return {
        id: job.id,
        queue: job.queue,
        name: job.name,
        payload: job.data as Readonly<unknown>,
        attempt: job.attemptsMade + 1,
        maxAttempts: Math.max(1, job.opts.attempts ?? 1),
        isFinalAttempt: isFinalAttempt(shape),
        traceId: jobTraceId(shape),
        enqueuedAt: job.timestamp,
        signal,
        updateProgress: async () => undefined,
    };
}

function resolveTrace(trace: ConsumerOptions['trace'], job: StoredJob): LogTraceCarrier {
    return typeof trace === 'function' ? trace(toMessageJob(job, undefined)) : trace ?? {};
}

/** How long the next attempt waits: `fixed` the base delay, `exponential` base × 2^(attempt-1). */
function backoffDelay(job: StoredJob): number {
    const backoff = job.opts.backoff;
    if (!backoff) return 0;
    return backoff.type === 'exponential' ? backoff.delay * 2 ** Math.max(0, job.attemptsMade - 1) : backoff.delay;
}

/** One running consumer of one queue. */
class InMemoryQueueRunner {
    private readonly active = new Map<StoredJob, { controller: AbortController; done: Promise<void> }>();
    private started: boolean;
    private paused = false;
    closed = false;

    constructor(
        private readonly store: InMemoryStore,
        private readonly queue: string,
        private readonly handlers: Record<string, JobHandler<string, unknown>>,
        private readonly options: ConsumerOptions,
    ) {
        this.started = options.autoStart ?? true;
        store.setWake(queue, () => this.schedulePump());
        this.schedulePump();
    }

    isRunning(): boolean {
        return this.started && !this.paused && !this.closed;
    }

    async pause(): Promise<void> {
        this.paused = true;
    }

    async resume(): Promise<void> {
        this.started = true;
        this.paused = false;
        this.schedulePump();
    }

    async close(): Promise<void> {
        this.closed = true;
        this.store.setWake(this.queue, undefined);
        const running = [...this.active.values()];
        for (const { controller } of running) controller.abort(new Error('consumer closing'));
        await Promise.all(running.map(({ done }) => done));
    }

    async ping(): Promise<void> {
        if (this.closed) throw new Error(`Consumer of queue "${this.queue}" is closed`);
        if (this.store.broken) throw new Error('in-memory connection is broken');
    }

    /** Off the caller's stack: an enqueue never runs a handler synchronously. */
    private schedulePump(): void {
        void Promise.resolve().then(() => this.pump());
    }

    private capacity(): number {
        const local = Math.max(1, this.options.concurrency ?? 1);
        const global = this.store.getGlobalConcurrency(this.queue);
        return global === undefined ? local : Math.min(local, global);
    }

    private pump(): void {
        while (this.isRunning() && this.active.size < this.capacity()) {
            const job = this.store.takeNext(this.queue);
            if (!job) return;
            const controller = new AbortController();
            const done = this.run(job, controller.signal).finally(() => {
                this.active.delete(job);
                this.schedulePump();
            });
            this.active.set(job, { controller, done });
        }
    }

    private async run(job: StoredJob, signal: AbortSignal): Promise<void> {
        try {
            const result = await runJobWithLogs(runnable(job), () => this.dispatch(job, signal), {
                lifecycle: this.options.lifecycleLogs ?? true,
                log: resolveTrace(this.options.trace, job),
            });
            job.attemptsMade += 1;
            this.store.complete(job, result);
        } catch (error) {
            if (error instanceof DelayedError) return; // already parked by `dispatch`
            job.attemptsMade += 1;
            const failure = error instanceof Error ? error : new Error(String(error));
            const permanent = failure.name === 'UnrecoverableError' || job.attemptsMade >= Math.max(1, job.opts.attempts ?? 1);
            if (!permanent) {
                const wait = backoffDelay(job);
                if (wait > 0) this.store.delay(job, wait);
                else this.store.requeue(job);
                return;
            }
            this.store.fail(job, failure.message);
            // Always written, `lifecycleLogs` or not, as the BullMQ adapter's `failed` listener does.
            await logPermanentJobFailure(
                { ...runnable(job), data: job.data, failedReason: failure.message, stacktrace: [] } as never,
                failure,
                'active',
                resolveTrace(this.options.trace, job),
            );
        }
    }

    private async dispatch(job: StoredJob, signal: AbortSignal): Promise<unknown> {
        // Own-property lookup only: a job named `constructor` or `toString` must not reach the prototype.
        if (!Object.hasOwn(this.handlers, job.name)) {
            if ((this.options.unknownJobs ?? 'fail') === 'retry') {
                throw new Error(`Job name "${job.name}" not recognized for queue "${this.queue}"`);
            }
            throw new UnrecoverableError(`No handler for job "${job.name}" on queue "${this.queue}"`);
        }
        try {
            return await this.handlers[job.name]!(toMessageJob(job, signal));
        } catch (error) {
            if (error instanceof UnrecoverableJobError) throw new UnrecoverableError(error.message);
            if (isDeferJobError(error)) {
                // Back to delayed without consuming the attempt, and no failure.
                this.store.delay(job, error.delayMs);
                throw new DelayedError(`Job deferred for ${error.delayMs}ms`);
            }
            throw error;
        }
    }
}

/** In-memory consumer: one runner per queue, all on the service's shared store. */
export class InMemoryConsumer implements JobConsumer {
    private readonly runners = new Map<string, InMemoryQueueRunner>();

    constructor(readonly store: InMemoryStore) {}

    consume<J extends JobMap>(definition: QueueDefinition<J>, handlers: JobHandlers<J>, options: ConsumerOptions = {}): ConsumerHandle {
        const queue = definition.name;
        if (this.runners.has(queue)) throw new ConsumerAlreadyRunningError(queue);
        const runner = new InMemoryQueueRunner(
            this.store,
            queue,
            handlers as unknown as Record<JobName<J>, JobHandler<string, unknown>>,
            options,
        );
        this.runners.set(queue, runner);
        return {
            queue,
            isRunning: () => runner.isRunning(),
            pause: () => runner.pause(),
            resume: () => runner.resume(),
            close: async () => {
                await runner.close();
                if (this.runners.get(queue) === runner) this.runners.delete(queue);
            },
            ping: () => runner.ping(),
        };
    }

    async close(): Promise<void> {
        const runners = [...this.runners.values()];
        await Promise.all(runners.map((runner) => runner.close()));
        this.runners.clear();
    }
}
