import { DeferJobError, type MessageJob } from '@repo/backend-lib/services/message-service';
import { ADVISORY_LOCK_NAMESPACE } from '@repo/database';
import { AdvisoryLockBusyError } from '@repo/database/exceptions';
import { MediaRepository } from '@repo/database/repositories/media';
import { workerLogger } from '../core/logging/worker-logger';

/** A job that finds its media locked runs again after this, plus up to the jitter below. */
export const MEDIA_LOCK_DEFER_BASE_MS = 15_000;
/** Spreads deferred jobs out, so several waiting on one media don't all retry at the same moment. */
export const MEDIA_LOCK_DEFER_JITTER_MS = 5_000;

const isMediaId = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value > 0;

/**
 * Only THIS media's lock being busy defers the job. Any other busy lock the handler meets (the
 * storage lock, another media's) is the handler's own error and passes through unchanged.
 */
const isThisMediaBusy = (error: unknown, mediaId: number): error is AdvisoryLockBusyError =>
    error instanceof AdvisoryLockBusyError &&
    error.namespace === ADVISORY_LOCK_NAMESPACE.MEDIA &&
    error.key === mediaId;

/**
 * Wraps a media job handler so it runs entirely under that media's Postgres lock
 * (`MediaRepository.withMediaLock`): two jobs for one media, on any queue or instance, never run
 * side by side. When the lock is held, the job is deferred (`DeferJobError`, 15–20 s) instead of
 * waiting or failing: the consumer parks it without consuming an attempt or logging a failure.
 *
 * A payload without a valid media id runs unlocked (with a warning); the handler's own guards
 * decide what happens to it. Every other error passes through unchanged.
 *
 * @param mediaIdOf reads the media id from the job's payload
 */
export function lockedPerMedia<N extends string, P, R>(
    mediaIdOf: (job: MessageJob<N, P>) => unknown,
    handler: (job: MessageJob<N, P>) => Promise<R>,
): (job: MessageJob<N, P>) => Promise<R> {
    return async (job) => {
        const mediaId = mediaIdOf(job);
        if (!isMediaId(mediaId)) {
            workerLogger('media', job, { operation: 'media-lock' }).warn('Media job has no media id; running unlocked', {
                job_name: job.name,
                step: 'resolve-media-id',
            });
            return await handler(job);
        }

        try {
            return await MediaRepository.instance().withMediaLock(mediaId, () => handler(job));
        } catch (error) {
            if (!isThisMediaBusy(error, mediaId)) throw error;
            const delayMs = MEDIA_LOCK_DEFER_BASE_MS + Math.floor(Math.random() * MEDIA_LOCK_DEFER_JITTER_MS);
            workerLogger('media', job, { operation: 'media-lock' }).info('Media job deferred: media is locked', {
                media_id: mediaId,
                job_name: job.name,
                delay_ms: delayMs,
                step: 'acquire-lock',
            });
            throw new DeferJobError(delayMs);
        }
    };
}
