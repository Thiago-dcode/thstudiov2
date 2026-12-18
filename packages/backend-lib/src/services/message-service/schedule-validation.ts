import type { ScheduleRepeat } from './ports';

/**
 * The argument checks every `JobScheduler` / `QueueAdmin` adapter shares, so all of them refuse the
 * same input with the same `RangeError`.
 */
export function assertScheduleArgs(scheduleId: string, repeat: ScheduleRepeat): void {
    if (!scheduleId) throw new RangeError('A schedule needs a non-empty id');
    if ('cron' in repeat) {
        if (!repeat.cron) throw new RangeError(`Schedule "${scheduleId}" needs a non-empty cron pattern`);
        return;
    }
    if (!Number.isInteger(repeat.everyMs) || repeat.everyMs <= 0) {
        throw new RangeError(`Schedule "${scheduleId}" needs everyMs as a positive integer (got ${String(repeat.everyMs)})`);
    }
}

/** `undefined` (clear) or a positive integer; anything else is a `RangeError`. */
export function assertGlobalConcurrency(queue: string, limit: number | undefined): void {
    if (limit === undefined) return;
    if (!Number.isInteger(limit) || limit <= 0) {
        throw new RangeError(`Global concurrency of "${queue}" must be a positive integer or undefined (got ${String(limit)})`);
    }
}
