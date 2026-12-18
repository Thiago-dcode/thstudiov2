import { MEDIA_THUMBNAIL_QUEUE } from '@repo/common-lib/constants/queues';
import type { MediaThumbnailJobs } from '@repo/common-lib/types/media';
// The handle only: `define-queue` loads no driver, so importing this opens nothing.
import { defineQueue } from '../services/message-service/define-queue';

/**
 * The media thumbnail queue (cover re-extraction, thumbnail regeneration, delayed deletes of
 * replaced objects), declared once. `QueueHelper` produces into it and the worker consumes it,
 * both through the message service.
 */
export const mediaThumbnailQueue = defineQueue<MediaThumbnailJobs>(MEDIA_THUMBNAIL_QUEUE);
