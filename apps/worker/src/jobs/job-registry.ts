import {
    JOB_DATABASE_BACKUP,
    JOB_DELETE_REPLACED_MEDIA_OBJECT,
    JOB_FLUSH_LOGS,
    JOB_PROCESS_MEDIA,
    JOB_REGENERATE_MEDIA_THUMBNAIL,
    JOB_SET_VIDEO_THUMBNAIL,
} from '@repo/common-lib/constants/queues';
import type { MediaThumbnailJobs } from '@repo/common-lib/types/media';
import { logBuffer } from '@repo/backend-lib/config/logging';
import type { JobHandlers, MessageJob } from '@repo/backend-lib/services/message-service';
import { BackupProcessor } from '../processors/backup.processor';
import { MediaProcessor } from '../processors/media.processor';
import { lockedPerMedia } from './locked-per-media';
import type { BackupJobs, LogJobs, MediaProcessingJobs } from './queues';

/**
 * The processor of every job, per queue: with `message-consumers.ts`, the one place that ties the
 * worker's core to its domain. Media jobs are wrapped in `lockedPerMedia` here, never in the
 * processor.
 */

/** process-media, under its media's lock (`payload.media.id`). Shared by `media` and `media-video`. */
export const mediaHandlers: JobHandlers<MediaProcessingJobs> = {
    [JOB_PROCESS_MEDIA]: lockedPerMedia(
        (job) => job.payload?.media?.id,
        (job) => MediaProcessor.handle(job),
    ),
};

/** Every thumbnail-queue job, under its media's lock (`payload.media_id`). */
const thumbnailJob = lockedPerMedia(
    (job: MessageJob<string, MediaThumbnailJobs[keyof MediaThumbnailJobs]>) => job.payload?.media_id,
    (job) => MediaProcessor.handle(job),
);

export const thumbnailHandlers: JobHandlers<MediaThumbnailJobs> = {
    [JOB_REGENERATE_MEDIA_THUMBNAIL]: thumbnailJob,
    [JOB_SET_VIDEO_THUMBNAIL]: thumbnailJob,
    [JOB_DELETE_REPLACED_MEDIA_OBJECT]: thumbnailJob,
};

/** Returns the backup's result as the job result, so `dbcli db:backup` can report it. */
export const backupHandlers: JobHandlers<BackupJobs> = {
    [JOB_DATABASE_BACKUP]: () => BackupProcessor.handle(),
};

/** The only flush of the shared log buffer, scheduled every 5 s (`scheduleLogFlush`). */
export const logHandlers: JobHandlers<LogJobs> = {
    [JOB_FLUSH_LOGS]: () => logBuffer.flush(),
};
