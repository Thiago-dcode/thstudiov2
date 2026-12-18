/**
 * Test helper (not a spec): a driver-neutral `MessageJob` from the queued-job fields a fake used to
 * carry (`data`, `attemptsMade`, `opts.attempts`, `opts.telemetry`), with the same arithmetic as
 * the message-service consumers: `attempt = attemptsMade + 1`, `maxAttempts = opts.attempts ?? 1`,
 * the trace id read from `opts.telemetry`.
 */
import type { MessageJob } from '@repo/backend-lib/services/message-service';
import { jobTraceId } from '@repo/backend-lib/utils';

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
        queue: fake.queueName ?? 'media',
        name: fake.name ?? 'process-media',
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
