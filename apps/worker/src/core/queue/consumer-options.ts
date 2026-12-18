import { LOG_QUEUE } from '@repo/common-lib/constants/queues';
import type { ConsumerOptions } from '@repo/backend-lib/services/message-service';
import { workerTraceCarrier } from '../logging/worker-logger';
import { MEDIA_JOB_LOCK_MS, queueConcurrency } from './concurrency';

/**
 * The consumer options every worker queue shares: its concurrency (`QUEUE_LIMITS`), the lock
 * window, lifecycle lines (none for the log queue, which flushes every 5 s and would only log
 * itself), and the worker's own service and job context on every lifecycle line. `jobs/` adds only
 * `unknownJobs`.
 */
export function workerConsumerOptions(queueName: string): ConsumerOptions {
    const concurrency = queueConcurrency(queueName);
    console.log(`[worker] queue ${queueName}: concurrency ${concurrency}`);
    return {
        concurrency,
        lockDurationMs: MEDIA_JOB_LOCK_MS,
        stalledIntervalMs: MEDIA_JOB_LOCK_MS,
        lifecycleLogs: queueName !== LOG_QUEUE,
        trace: (job) => workerTraceCarrier(job),
    };
}
