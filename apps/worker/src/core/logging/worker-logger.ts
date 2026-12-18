import { logService } from '@repo/backend-lib/config/logging';
import { type LogTraceCarrier, jobLogContext, jobTraceId } from '@repo/backend-lib/utils';
import { withJobTrace } from '@repo/backend-lib/utils/job-trace';
import type { MessageJob } from '@repo/backend-lib/services/message-service';
import type { LogChannel } from '@repo/common-lib/types/log';

/** The worker's logger: `request` is the job's context (`JobLogContext`), `service` is `worker`. */
export type WorkerLogger = ReturnType<typeof logService.worker>;

/** The job a worker handler runs: the message service's driver-neutral job. */
export type WorkerJob = MessageJob<string, unknown>;

/**
 * The fields the shared job-trace helpers (`jobLogContext`, `jobTraceId`) read, from a message job:
 * `attemptsMade` is the attempts before this one and the trace id sits in `opts.telemetry`, exactly
 * as on the queued job, so the context and trace id are the same as before the move.
 */
const toRunnableJob = (job: WorkerJob) => ({
    id: job.id ?? undefined,
    name: job.name,
    queueName: job.queue,
    attemptsMade: job.attempt - 1,
    opts: withJobTrace({ attempts: job.maxAttempts }, job.traceId),
});

/**
 * A logger for one worker job. Its lines carry the trace id of whoever enqueued the job and, as
 * `request`, the job's allow-listed context (queue, name, id, attempt), never its payload. The
 * context is read per line, from a closure over this job: no state is shared between jobs.
 */
export function workerLogger(
    channel: LogChannel,
    job?: WorkerJob | null,
    { operation }: { operation?: string } = {},
): WorkerLogger {
    return logService.worker({
        id: jobTraceId(job ? toRunnableJob(job) : null),
        ...(job ? { globalContext: () => jobLogContext(toRunnableJob(job)) } : {}),
        defaultOptions: operation ? { channel, operation } : { channel },
    });
}

/**
 * The carrier a job passes to `QueueHelper.*(…, log)` and the consumer's `trace` option (lifecycle
 * and permanent-failure lines): the worker's service, the job's trace id and its request context.
 */
export function workerTraceCarrier(job?: WorkerJob | null): LogTraceCarrier {
    return {
        service: 'worker',
        id: jobTraceId(job ? toRunnableJob(job) : null),
        ...(job ? { globalContext: () => jobLogContext(toRunnableJob(job)) } : {}),
    };
}
