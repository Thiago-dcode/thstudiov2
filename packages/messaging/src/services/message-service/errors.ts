/**
 * Thrown by a handler when retrying cannot help (bad payload, the record is gone): the job fails
 * now, its remaining attempts are skipped. Each driver maps it to its own equivalent.
 */
export class UnrecoverableJobError extends Error {
    override readonly name = 'UnrecoverableJobError';

    constructor(message: string, options?: { cause?: unknown }) {
        super(message, options);
    }
}

/** Thrown by `consume` when the queue already has a consumer in this process. */
export class ConsumerAlreadyRunningError extends Error {
    override readonly name = 'ConsumerAlreadyRunningError';

    constructor(queue: string) {
        super(`A consumer for queue "${queue}" is already running`);
    }
}

/**
 * Thrown by a handler when the job cannot run yet but will later (a lock another job holds): the
 * job goes back to the queue and runs again after `delayMs`, without consuming an attempt and
 * without a failure. Each driver maps it to its own equivalent.
 */
export class DeferJobError extends Error {
    override readonly name = 'DeferJobError';

    readonly delayMs: number;

    constructor(delayMs: number) {
        super(`Job deferred for ${String(delayMs)}ms`);
        if (!Number.isFinite(delayMs) || delayMs < 0) {
            throw new RangeError(`DeferJobError needs a finite, non-negative delay (got ${String(delayMs)})`);
        }
        this.delayMs = delayMs;
    }
}

/** Whether `error` is a {@link DeferJobError}, also across duplicate copies of this module. */
export function isDeferJobError(error: unknown): error is DeferJobError {
    return (
        error instanceof DeferJobError ||
        (error instanceof Error && error.name === 'DeferJobError' && typeof (error as { delayMs?: unknown }).delayMs === 'number')
    );
}
