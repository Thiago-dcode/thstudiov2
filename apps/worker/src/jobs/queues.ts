import {
    BACKUP_QUEUE,
    JOB_DATABASE_BACKUP,
    JOB_FLUSH_LOGS,
    JOB_PROCESS_MEDIA,
    LOG_QUEUE,
    MEDIA_QUEUE,
    MEDIA_VIDEO_QUEUE,
} from '@repo/common-lib/constants/queues';
import type { MediaJobDto } from '@repo/common-lib/types/media';
import { defineQueue } from '@repo/backend-lib/services/message-service';

/**
 * The contract of every queue this worker consumes: its name and the payload of each job. Queue and
 * job names come from common-lib, so producers elsewhere (the api's `QueueHelper`) and this worker
 * cannot drift apart.
 */

/** process-media: images on `media`, videos on `media-video`, the same job on both. */
export type MediaProcessingJobs = { [JOB_PROCESS_MEDIA]: MediaJobDto };

export const mediaQueue = defineQueue<MediaProcessingJobs>(MEDIA_QUEUE);
export const mediaVideoQueue = defineQueue<MediaProcessingJobs>(MEDIA_VIDEO_QUEUE);

/** The daily database backup (`scheduleDatabaseBackup`). */
export type BackupJobs = { [JOB_DATABASE_BACKUP]: Record<string, never> };
export const backupQueue = defineQueue<BackupJobs>(BACKUP_QUEUE);

/** The shared log buffer's flush, every 5 s (`scheduleLogFlush`). */
export type LogJobs = { [JOB_FLUSH_LOGS]: Record<string, never> };
export const logQueue = defineQueue<LogJobs>(LOG_QUEUE);

/** Declared once in backend-lib, where `QueueHelper` produces into it. */
export { mediaThumbnailQueue } from '@repo/backend-lib/utils/media-thumbnail-queue';
