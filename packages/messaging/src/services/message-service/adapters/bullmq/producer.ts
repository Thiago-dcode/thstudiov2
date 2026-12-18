import { Queue } from 'bullmq';
import { enqueueJob, enqueueJobs } from '../../../../utils/job-trace';
import type {
    BulkJob,
    EnqueuedJob,
    EnqueueArgs,
    JobMap,
    JobName,
    JobProducer,
    QueueDefinition,
} from '../../ports';
import type { LogTraceCarrier } from '../../../../utils/job-trace';
import { logService } from '@repo/logging/config/logging';
import { mergeEnqueueOptions, toBullMqJobOptions, toJobId } from './options';
import { bullMqConnectionOptions, type BullMqConnectionConfig } from './config';

/**
 * Built on first use, not at import. Kept lazy from when `config/logging` reached `QueueHelper`
 * (critical alert mail) and so this driver, before `logService` existed; the sink port broke that cycle.
 */
let queueLogger: ReturnType<typeof logService.lib> | undefined;
const queueLog = () => (queueLogger ??= logService.lib({ defaultOptions: { channel: 'queue' } }));

/**
 * BullMQ producer. Opens one `Queue` per queue name on first use and reuses it. Enqueues go through
 * `enqueueJob(s)`, so the trace id travels with the job and the "Job enqueued" line is written.
 */
export class BullMqProducer implements JobProducer {
    private readonly queues = new Map<string, Queue>();
    private closed = false;

    constructor(private readonly config: BullMqConnectionConfig) {}

    async enqueue<J extends JobMap, N extends JobName<J>>(
        queue: QueueDefinition<J>,
        ...[name, payload, options]: EnqueueArgs<J, N>
    ): Promise<EnqueuedJob<N>> {
        const opts = toBullMqJobOptions(mergeEnqueueOptions(this.config.defaultEnqueueOptions, options));
        const job = await enqueueJob(this.queue(queue.name), name, payload, opts, options?.trace);
        // `EnqueueArgs` distributes over N, so destructuring widens `name`; it is still the N given.
        return { id: toJobId(job?.id), queue: queue.name, name: name as N };
    }

    async enqueueBulk<J extends JobMap>(
        queue: QueueDefinition<J>,
        jobs: readonly BulkJob<J>[],
        options?: { trace?: LogTraceCarrier },
    ): Promise<EnqueuedJob<JobName<J>>[]> {
        if (jobs.length === 0) return [];
        const added = await enqueueJobs(
            this.queue(queue.name),
            jobs.map((job) => ({
                name: job.name,
                data: job.payload,
                opts: toBullMqJobOptions(mergeEnqueueOptions(this.config.defaultEnqueueOptions, job.options)),
            })),
            options?.trace,
        );
        // `addBulk` returns the jobs in the order given.
        return added.map((job, index) => ({
            id: toJobId(job?.id),
            queue: queue.name,
            name: jobs[index]!.name as JobName<J>,
        }));
    }

    async close(): Promise<void> {
        this.closed = true;
        const queues = [...this.queues.values()];
        this.queues.clear();
        await Promise.all(queues.map((queue) => queue.close()));
    }

    private queue(name: string): Queue {
        // A late enqueue would open a Queue nobody closes.
        if (this.closed) throw new Error('Message producer is closed');
        let queue = this.queues.get(name);
        if (!queue) {
            queue = new Queue(name, bullMqConnectionOptions(this.config));
            // Without a listener an `error` event (Redis down) would crash the process.
            queue.on('error', (error) => {
                queueLog().error('Queue connection error', {
                    queue: name,
                    error_name: error.name,
                    error_message: error.message.slice(0, 300),
                    operation: 'enqueue',
                });
            });
            this.queues.set(name, queue);
        }
        return queue;
    }
}
