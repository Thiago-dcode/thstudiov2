/**
 * Test helper (not a spec): a driver-neutral `MessageJob` from the queued-job fields a fake used to
 * carry (`data`, `attemptsMade`, `opts.attempts`, `opts.telemetry`), with the same arithmetic as
 * the message-service consumers: `attempt = attemptsMade + 1`, `maxAttempts = opts.attempts ?? 1`,
 * the trace id read from `opts.telemetry`. Mirrors `apps/worker/src/__tests__/message-job.ts`.
 */
import type { MessageJob } from '@repo/messaging/services/message-service';
import { jobTraceId } from '@repo/messaging/utils';
import { jobTraceIdFor } from 'src/common/messaging/queue-consumer';
import { runWithTraceId } from 'src/common/services/request-storage';

export type QueuedJobFake = {
  id?: string;
  name?: string;
  queueName?: string;
  data?: unknown;
  attemptsMade?: number;
  opts?: { attempts?: number; telemetry?: { metadata?: string } };
  timestamp?: number;
};

export function messageJob<P = any>(fake: QueuedJobFake = {}): MessageJob<string, P> {
  const attempt = (fake.attemptsMade ?? 0) + 1;
  const maxAttempts = Math.max(1, fake.opts?.attempts ?? 1);
  return {
    id: fake.id ?? null,
    queue: fake.queueName ?? 'test-queue',
    name: fake.name ?? 'test-job',
    payload: fake.data as P,
    attempt,
    maxAttempts,
    isFinalAttempt: attempt >= maxAttempts,
    traceId: jobTraceId({ opts: (fake.opts ?? {}) as never }),
    enqueuedAt: fake.timestamp ?? 0,
    signal: undefined,
    updateProgress: async () => undefined,
  };
}

/**
 * Runs the handler a consumer registered for `fake.name`, as the consumer would hand it a job built
 * from the queued-job fields a spec fakes (see `messageJob`). A name with no handler throws, as the
 * adapter's `unknownJobs: 'retry'` fails the attempt.
 */
export function runHandler(
  consumer: { queue: { name: string }; handlers: object },
  fake: QueuedJobFake | Record<string, any> = {},
): Promise<unknown> {
  const name = (fake as QueuedJobFake).name;
  const handler = (consumer.handlers as Record<string, ((job: MessageJob) => Promise<unknown>) | undefined>)[name ?? ''];
  if (!handler) return Promise.reject(new Error(`Job name "${name}" not recognized`));
  const job = messageJob({ queueName: consumer.queue.name, ...(fake as QueuedJobFake) });
  // As the consumer runs it: the handler's own lines and enqueues share the job's trace id.
  return runWithTraceId(jobTraceIdFor(job), () => handler(job));
}
