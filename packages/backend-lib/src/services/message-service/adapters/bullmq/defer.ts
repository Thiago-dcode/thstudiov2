import { DelayedError, type Job } from 'bullmq';

/**
 * BullMQ's translation of `DeferJobError`: moves the job back to delayed until `now + delayMs` and
 * throws `DelayedError`, which tells the worker the job was not finished, so no attempt is consumed
 * (`moveToDelayed` skips the attempt) and no `failed` event fires. Needs the job's lock token; without
 * it the job cannot be moved, so the attempt fails normally instead.
 *
 * Adapter-internal: only `BullMqConsumer` uses it. Host apps throw `DeferJobError` and never see
 * BullMQ.
 */
export async function deferBullMqJob(
    job: Pick<Job, 'moveToDelayed'>,
    token: string | undefined,
    delayMs: number,
): Promise<never> {
    if (!token) throw new Error('Cannot defer a job without its lock token');
    await job.moveToDelayed(Date.now() + delayMs, token);
    throw new DelayedError();
}
