import type { JobsOptions } from 'bullmq';
import type { EnqueueOptions } from '../../ports';

export { mergeEnqueueOptions } from '../../enqueue-options';

/** Driver-neutral enqueue options → BullMQ `JobsOptions`. Unset fields stay unset (BullMQ defaults). */
export function toBullMqJobOptions(options: Omit<EnqueueOptions, 'trace'> = {}): JobsOptions {
    const opts: JobsOptions = {};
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

/** BullMQ ids are strings at runtime but typed loosely; `null` when there is none. */
export function toJobId(id: string | number | null | undefined): string | null {
    return id === undefined || id === null ? null : String(id);
}
