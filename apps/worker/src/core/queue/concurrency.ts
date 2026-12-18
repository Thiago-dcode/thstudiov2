import { MEDIA_QUEUE, MEDIA_THUMBNAIL_QUEUE, MEDIA_VIDEO_QUEUE } from '@repo/common-lib/constants/queues';
import type { JobMap, QueueAdmin, QueueDefinition } from '@repo/backend-lib/services/message-service';

/**
 * The two concurrency limits a queue can have. They are different things, so both can be set:
 * - `local`: jobs at once in THIS process (the consumer's `concurrency`), so with two worker
 *   instances a local limit of 1 still runs two jobs at once (one per instance).
 * - `global`: jobs at once across ALL instances. Stored by the driver on the queue itself.
 */
type QueueLimits = {
    /** Read from `env`; anything but a positive whole number falls back to `fallback`. */
    local?: { env: string; fallback: number };
    global?: number;
};

/**
 * How long a consumer may hold a job before the driver assumes the worker died (its lock and
 * stalled-check window).
 *
 * Sized for the slowest thing the worker runs - a full-length video transcode - not for the
 * average job, because the cost of being too low is a duplicate run of work that is not
 * safely repeatable, while the cost of being too high is only a delayed retry after a crash.
 * Applies to every worker queue (`workerConsumerOptions`), backup and log included.
 */
export const MEDIA_JOB_LOCK_MS = 10 * 60 * 1000;

/**
 * Every queue's limits. A queue not listed runs one job at a time per instance, with no global
 * limit (one backup or log flush at a time is what we want).
 *
 * Images are light and mostly wait on S3 and moderation. Each video runs its own ffmpeg (up to 4
 * threads) and temp files, so size those to the server's cores, RAM and disk. Thumbnails run a few
 * at a time per instance: two jobs for the same media never overlap because every media job holds
 * that media's Postgres lock, and the cover sequence makes the artist's last pick win, so no
 * fleet-wide serialisation is needed.
 *
 * Pool pressure: every running media job pins one Postgres connection for its media lock, plus one
 * more while process-media holds the storage lock. Keep `2 × (image + video + thumbnail)` well
 * under the pool's `max` of 30 when raising these.
 */
const QUEUE_LIMITS: Record<string, QueueLimits> = {
    [MEDIA_QUEUE]: { local: { env: 'MEDIA_IMAGE_CONCURRENCY', fallback: 4 } },
    [MEDIA_VIDEO_QUEUE]: { local: { env: 'MEDIA_VIDEO_CONCURRENCY', fallback: 1 } },
    [MEDIA_THUMBNAIL_QUEUE]: { local: { env: 'MEDIA_THUMBNAIL_CONCURRENCY', fallback: 2 } },
};

/** The consumer concurrency of `queue` in this process. Never invalid: the driver refuses to start on it. */
export const queueConcurrency = (queue: string): number => {
    const local = QUEUE_LIMITS[queue]?.local;
    if (!local) return 1;
    const value = Number(process.env[local.env]);
    return Number.isInteger(value) && value > 0 ? value : local.fallback;
};

/** The fleet-wide limit of `queue`, or `undefined` for none. */
export const queueGlobalConcurrency = (queue: string): number | undefined => QUEUE_LIMITS[queue]?.global;

/**
 * Makes the stored queue settings match `QUEUE_LIMITS` for every queue this worker consumes: sets
 * the global limits listed, and clears it on every other queue (`undefined`), so removing an entry
 * also removes the limit it stored. Idempotent, so every instance runs it at startup.
 */
export const applyGlobalConcurrency = (
    admin: Pick<QueueAdmin, 'setGlobalConcurrency'>,
    queues: readonly QueueDefinition<JobMap>[],
) => Promise.all(queues.map((queue) => admin.setGlobalConcurrency(queue, queueGlobalConcurrency(queue.name))));
