import { enqueueJob, enqueueJobs, type LogTraceCarrier } from '../../../../utils/job-trace';
import { mergeEnqueueOptions } from '../../enqueue-options';
import type { BulkJob, EnqueueArgs, EnqueuedJob, EnqueueOptions, JobMap, JobName, JobProducer, QueueDefinition } from '../../ports';
import { toStoredJobOptions, type InMemoryStore, type StoredJobOptions } from './store';

type QueueLike = Parameters<typeof enqueueJob>[0];

/**
 * In-memory producer. Enqueues go through the same `enqueueJob(s)` helpers as the BullMQ adapter,
 * so the trace id lands in `opts.telemetry` and the "Job enqueued" lines are identical.
 */
export class InMemoryProducer implements JobProducer {
    private closed = false;

    constructor(
        readonly store: InMemoryStore,
        private readonly defaults?: Omit<EnqueueOptions, 'trace' | 'jobId' | 'deduplicationId' | 'deduplication'>,
    ) {}

    async enqueue<J extends JobMap, N extends JobName<J>>(
        queue: QueueDefinition<J>,
        ...[name, payload, options]: EnqueueArgs<J, N>
    ): Promise<EnqueuedJob<N>> {
        const opts = toStoredJobOptions(mergeEnqueueOptions(this.defaults, options));
        const job = await enqueueJob(this.queueLike(queue.name), name, payload, opts as never, options?.trace);
        return { id: String(job.id), queue: queue.name, name: name as N };
    }

    async enqueueBulk<J extends JobMap>(
        queue: QueueDefinition<J>,
        jobs: readonly BulkJob<J>[],
        options?: { trace?: LogTraceCarrier },
    ): Promise<EnqueuedJob<JobName<J>>[]> {
        if (jobs.length === 0) return [];
        const added = await enqueueJobs(
            this.queueLike(queue.name),
            jobs.map((job) => ({
                name: job.name,
                data: job.payload,
                opts: toStoredJobOptions(mergeEnqueueOptions(this.defaults, job.options)) as never,
            })),
            options?.trace,
        );
        return added.map((job, index) => ({ id: String(job.id), queue: queue.name, name: jobs[index]!.name as JobName<J> }));
    }

    async close(): Promise<void> {
        this.closed = true;
    }

    /** The two calls `enqueueJob(s)` make on a queue, backed by the store. */
    private queueLike(name: string): QueueLike {
        if (this.closed) throw new Error('Message producer is closed');
        const add = (jobName: string, data: unknown, opts?: StoredJobOptions) =>
            this.store.add(name, jobName, data, opts ?? {});
        return {
            name,
            add: async (jobName: string, data: unknown, opts?: StoredJobOptions) => add(jobName, data, opts),
            addBulk: async (jobs: { name: string; data: unknown; opts?: StoredJobOptions }[]) =>
                jobs.map((job) => add(job.name, job.data, job.opts)),
        } as unknown as QueueLike;
    }
}
