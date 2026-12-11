import {
    ACCOUNT_DELETION_QUEUE,
    AI_MEDIA_QUEUE,
    AI_QUEUE,
    BACKUP_QUEUE,
    COMPLETE_ACCOUNT_INVITATION_QUEUE,
    EDGE_CACHE_QUEUE,
    EMAIL_PREFERENCES_QUEUE,
    JOB_PURGE_ARTIST_EDGE_CACHE,
    JOB_PURGE_HOMEPAGE_EDGE_CACHE,
    JOB_COMPUTE_USER_METRICS,
    JOB_DATABASE_BACKUP,
    JOB_DELETE_USER_ACCOUNT,
    JOB_SEND_ACCOUNT_DELETION_WARNING,
    JOB_SEND_COMPLETE_ACCOUNT_INVITATION,
    JOB_CREATE_OR_UPDATE_LOCATION,
    JOB_CREATE_OR_UPDATE_USER_NOTIFICATION,
    JOB_CREATE_STORAGE_REQUEST,
    JOB_CREATE_USER_CONTACT,
    JOB_CREATE_WAIT_LIST_ENTRY,
    JOB_GENERATE_ENTITY_METADATA,
    JOB_GENERATE_MEDIA_METADATA,
    JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY,
    JOB_GENERATE_SINGLE_ENTITY_METADATA,
    JOB_INVITE_WAIT_LIST_BATCH,
    JOB_SEND_WAIT_LIST_VALIDATED_EMAIL,
    JOB_PROCESS_MEDIA,
    JOB_REGENERATE_MEDIA_THUMBNAIL,
    JOB_SET_VIDEO_THUMBNAIL,
    JOB_DELETE_REPLACED_MEDIA_OBJECT,
    JOB_DELETE_USER_FOLDER,
    JOB_UPDATE_FOLDER_MEDIA,
    JOB_INVALIDATE_MEDIA_SEO_CACHE,
    JOB_UPDATE_MEDIA,
    JOB_UPDATE_PROFILE_STATUS,
    JOB_RECORD_LLM_USAGE,
    JOB_RECORD_MEDIA_MODERATION,
    JOB_UPSERT_EMAIL_PREFERENCE_BY_EMAIL,
    LOCATION_QUEUE,
    MAIL_QUEUE,
    MEDIA_QUEUE,
    MEDIA_THUMBNAIL_QUEUE,
    MEDIA_VIDEO_QUEUE,
    MEDIA_FOLDER_UPDATE_QUEUE,
    MEDIA_UPDATE_QUEUE,
    STORAGE_REQUESTS_QUEUE,
    USER_CONTACTS_QUEUE,
    USER_FOLDERS_QUEUE,
    USER_METRICS_QUEUE,
    USER_NOTIFICATIONS_QUEUE,
    PROFILE_STATUS_QUEUE,
    WAIT_LIST_QUEUE,
    USER_REVIEWS_QUEUE,
    JOB_VALIDATE_USER_REVIEW,
} from '@repo/common-lib/constants/queues';
import type { ValidateUserReviewJobInput } from '@repo/common-lib/types/user-review';
import { config } from '@repo/common-lib/config';
import { CreateMediaModerationInput } from '@repo/common-lib/types/media-moderation';
import {
    GenerateEntityMetadataPayload,
    GenerateMediaMetadataInput,
    GenerateSingleEntityMetadataPayload,
} from '@repo/common-lib/types/ai';
import { CreateLlmTokensUsageInput } from '@repo/common-lib/types/llm-tokens-usage';
import { CreateUserContactInput } from '@repo/common-lib/types/user-contact';
import {
    CreateWaitListJobInput,
    InviteWaitListBatchJobInput,
    SendWaitListValidatedEmailJobInput,
} from '@repo/common-lib/types/wait-list';
import { CreateOrUpdateLocationPayload } from '@repo/common-lib/types/location';
import { CreateUserStorageRequestInput } from '@repo/common-lib/types/user-storage-request';
import { CreateOrUpdateEmailPreferencePayload } from '@repo/common-lib/types/email-preferences';
import { CreateUserNotificationInput } from '@repo/common-lib/types/user-notification';
import type { DeleteUserFolderJobInput, UpdateFolderMediaJobInput } from '@repo/common-lib/types/user-folder';
import { UpdateProfileStatusJobInput } from '@repo/common-lib/types/profile-status';
import { MailJob } from '@repo/common-lib/types/mail';
import { AccountDeletionJobInput, CompleteAccountInvitationJobInput } from '@repo/common-lib/types/user';
import { PurgeArtistEdgeCacheJobInput, PurgeHomepageEdgeCacheJobInput } from '@repo/common-lib/types/edge-cache';
import { EDGE_PURGE_DEBOUNCE_MS } from '@repo/common-lib/constants/edge-cache';
import {
    DeleteReplacedMediaObjectJobInput,
    InvalidateMediaSeoCacheJobInput,
    MediaJobDto,
    RegenerateMediaThumbnailJobInput,
    SetVideoThumbnailJobInput,
    UpdateMediaJobInput,
} from '@repo/common-lib/types/media';
import { JobsOptions, Queue, QueueEvents } from "bullmq";
import { randomUUID } from 'node:crypto';
import { enqueueJob, enqueueJobs, type LogTraceCarrier } from './job-trace';

/**
 * BullMQ silently drops an `add` whose jobId already exists. `Date.now()` alone collides for jobs
 * added in the same millisecond (one upload records every stored object in one `Promise.all`), so
 * every job that must not be merged with a twin gets a random part too.
 */
const uniqueJobSuffix = () => `${Date.now()}-${randomUUID()}`;

/**
 * How long a single-entity SEO job waits before running. Acts as a debounce window: repeated triggers
 * for the same entity within it collapse into one generation.
 */
export const SINGLE_ENTITY_METADATA_DEBOUNCE_MS = 60_000;

export class QueueHelper {

    /**
     * Hard-deletes an account past its grace period. Deterministic per user so the daily task can
     * never queue two deletions of the same account; `removeOnFail` so a failed run is retried by
     * the next day's task instead of being blocked by the dead job id.
     */
    static async createDeleteUserAccountJob(dto: AccountDeletionJobInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(ACCOUNT_DELETION_QUEUE),
            JOB_DELETE_USER_ACCOUNT,
            dto,
            {
                jobId: `delete-user-account-${dto.user_id}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /**
     * The "your account will be deleted in 2 days" email. Deterministic per user; the processor's
     * `deletion_warning_sent_at` stamp is what keeps a later re-enqueue from sending it twice.
     */
    static async createAccountDeletionWarningJob(dto: AccountDeletionJobInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(ACCOUNT_DELETION_QUEUE),
            JOB_SEND_ACCOUNT_DELETION_WARNING,
            dto,
            {
                jobId: `account-deletion-warning-${dto.user_id}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /**
     * One "create your first portfolio" invitation email. Deterministic per user and step; the
     * processor's conditional claim on `complete_account_invitation_count` is what keeps a later
     * re-enqueue (or an overlapping run) from sending it twice.
     */
    static async createCompleteAccountInvitationJob(dto: CompleteAccountInvitationJobInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(COMPLETE_ACCOUNT_INVITATION_QUEUE),
            JOB_SEND_COMPLETE_ACCOUNT_INVITATION,
            dto,
            {
                jobId: `complete-account-invitation-${dto.user_id}-${dto.step}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /** Outside Nest DI: same Redis URL shape as `BullModule.forRootAsync`. */
    static createQueue(name: string): Queue {
        return new Queue(name, { connection: { url: config().redis.url } });
    }

    /**
     * One mail queue per process, created on first use and kept open. Mail is enqueued often
     * (every critical alert, every transactional mail), and a `Queue` per call opened a Redis
     * connection that was never closed.
     */
    private static mailQueue: Queue | null = null;
    private static getMailQueue(): Queue {
        QueueHelper.mailQueue ??= QueueHelper.createQueue(MAIL_QUEUE);
        return QueueHelper.mailQueue;
    }

    /**
     * Runs one database backup now and waits for it, resolving with the worker's return value.
     *
     * Queued rather than called directly: only the worker image ships `pg_dump`. Same job name as
     * the daily scheduler, so it goes through the same processor; the unique id keeps it from being
     * merged with a scheduled run. No retries: the caller is watching and can simply run it again.
     * Rejects when the job fails or does not finish within `timeoutMs` (e.g. no worker running).
     */
    static async runDatabaseBackupJob(timeoutMs: number, log: LogTraceCarrier = {}): Promise<unknown> {
        const connection = { url: config().redis.url };
        const queue = new Queue(BACKUP_QUEUE, { connection });
        const events = new QueueEvents(BACKUP_QUEUE, { connection });
        try {
            // Subscribe before adding, so a fast job's "completed" event cannot be missed.
            await events.waitUntilReady();
            const job = await enqueueJob(queue, JOB_DATABASE_BACKUP, {}, {
                jobId: `database-backup-manual-${uniqueJobSuffix()}`,
                attempts: 1,
                removeOnComplete: 30,
                removeOnFail: 30,
            }, log);
            return await job.waitUntilFinished(events, timeoutMs);
        } finally {
            await events.close();
            await queue.close();
        }
    }

    /**
     * `deduplication` drops the job when one with the same id was added within `ttl` ms, across
     * every process sharing Redis (the critical alert throttle uses it).
     */
    static async createMailJob(dto: MailJob, opts?: { deduplication?: { id: string; ttl: number } }, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.getMailQueue(),
            dto.name,
            dto.payload,
            {
                jobId: `mail-${dto.name}-${uniqueJobSuffix()}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
                ...(opts?.deduplication ? { deduplication: opts.deduplication } : {}),
            },
            log,
        );
    }

    static async createLlmUsageJob(dto: CreateLlmTokensUsageInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(AI_QUEUE),
            JOB_RECORD_LLM_USAGE,
            dto,
            {
                jobId: `llm-usage-${dto.user_id}-${uniqueJobSuffix()}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    static async createMediaModerationJob(dto: CreateMediaModerationInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(AI_QUEUE),
            JOB_RECORD_MEDIA_MODERATION,
            dto,
            {
                jobId: `moderation-${dto.user_id}-${uniqueJobSuffix()}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    static async createGenerateEntityMetadataJob(dto: GenerateEntityMetadataPayload, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(AI_QUEUE),
            JOB_GENERATE_ENTITY_METADATA,
            dto,
            {
                jobId: `entity-metadata-${dto.entity}-${Date.now()}`,
                priority: 20,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /**
     * Enqueue SEO generation for one entity. The jobId is deterministic (no timestamp) so bursts
     * targeting the same entity collapse into one generation: BullMQ drops an add whose id is
     * already queued. Pass `{ delay }` for the event debounce window; omit it for the nightly sweep.
     */
    static async createGenerateSingleEntityMetadataJob(
        dto: GenerateSingleEntityMetadataPayload,
        jobOptions?: JobsOptions,
        log: LogTraceCarrier = {},
    ) {
        await enqueueJob(QueueHelper.createQueue(AI_QUEUE),
            JOB_GENERATE_SINGLE_ENTITY_METADATA,
            dto,
            {
                jobId: `single-entity-metadata-${dto.entity}-${dto.id}`,
                priority: 20,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
                ...jobOptions,
            },
            log,
        );
    }

    /**
     * Enqueue SEO generation for one media. The jobId is deterministic (no timestamp) so
     * double-clicks collapse into one generation. removeOnFail so a failed job does not
     * block a later retry.
     */
    static async createGenerateMediaMetadataJob(dto: GenerateMediaMetadataInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(AI_MEDIA_QUEUE),
            JOB_GENERATE_MEDIA_METADATA,
            dto,
            {
                jobId: `generate-media-metadata-${dto.media_id}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /**
     * Enqueue status update + notification + generate-media-metadata job. Deterministic jobId so
     * double-clicks collapse. removeOnFail so a failed job does not block a later retry.
     */
    static async createGenerateMediaMetadataAndNotifyJob(dto: GenerateMediaMetadataInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(AI_MEDIA_QUEUE),
            JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY,
            dto,
            {
                jobId: `generate-media-metadata-and-notify-${dto.media_id}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    static async createUserContactJob(dto: CreateUserContactInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(USER_CONTACTS_QUEUE),
            JOB_CREATE_USER_CONTACT,
            dto,
            {
                jobId: `contact-${dto.user_id}-${uniqueJobSuffix()}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    static async createWaitListEntryJob(dto: CreateWaitListJobInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(WAIT_LIST_QUEUE),
            JOB_CREATE_WAIT_LIST_ENTRY,
            dto,
            {
                jobId: `wait-list-create-${encodeURIComponent(dto.email.trim().toLowerCase())}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /**
     * Deterministic per entry: concurrent validations of the same token (the validation page is
     * server-rendered several times per visit) collapse into one pending job. `removeOnFail` so a
     * failed job doesn't block a later enqueue; the processor's `validated_email_sent_at` check is
     * what keeps a re-enqueue after completion from sending twice.
     */
    /**
     * One job per review: the deterministic id means a review is checked once, and a repeat enqueue
     * is refused by BullMQ instead of paying for a second AI call. Failed jobs are removed so a
     * later attempt is not blocked.
     */
    static async createValidateUserReviewJob(dto: ValidateUserReviewJobInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(USER_REVIEWS_QUEUE),
            JOB_VALIDATE_USER_REVIEW,
            dto,
            {
                jobId: `user-review-validate-${dto.review_id}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 2000 },
            },
            log,
        );
    }

    static async createWaitListValidatedEmailJob(dto: SendWaitListValidatedEmailJobInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(WAIT_LIST_QUEUE),
            JOB_SEND_WAIT_LIST_VALIDATED_EMAIL,
            dto,
            {
                jobId: `wait-list-validated-${dto.wait_list_id}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    static async createInviteWaitListBatchJob(dto: InviteWaitListBatchJobInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(WAIT_LIST_QUEUE),
            JOB_INVITE_WAIT_LIST_BATCH,
            dto,
            {
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /**
     * Deliberately NOT deduplicated by `{type}-{entity_id}`: an entity's lifecycle emits the same
     * pair twice in quick succession (`updateAsync` queues `UPDATING`, then the update processor
     * queues `COMPLETED` milliseconds later), and BullMQ silently drops an `add` whose jobId is
     * already waiting or active. Losing the second one strands the card mid-flight forever — the
     * client has no polling or timeout to fall back on.
     *
     * Duplicates are harmless in return: the processor upserts the row by `(type, entity_id)` and
     * `getPayload` re-reads the entity, so each run emits current state.
     */
    static async createOrUpdateUserNotificationJob(dto: CreateUserNotificationInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(USER_NOTIFICATIONS_QUEUE),
            JOB_CREATE_OR_UPDATE_USER_NOTIFICATION,
            dto,
            {
                jobId: `user-notification-${dto.type}-${dto.entity_id}-${Date.now()}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    static async createOrUpdateLocationJob(dto: CreateOrUpdateLocationPayload, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(LOCATION_QUEUE),
            JOB_CREATE_OR_UPDATE_LOCATION,
            dto,
            {
                jobId: `location-${uniqueJobSuffix()}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    static async createStorageRequestJob(dto: CreateUserStorageRequestInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(STORAGE_REQUESTS_QUEUE),
            JOB_CREATE_STORAGE_REQUEST,
            dto,
            {
                jobId: `storage-${dto.user_id}-${uniqueJobSuffix()}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    static async createOrUpdateEmailPreferenceJob(dto: CreateOrUpdateEmailPreferencePayload, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(EMAIL_PREFERENCES_QUEUE),
            JOB_UPSERT_EMAIL_PREFERENCE_BY_EMAIL,
            dto,
            {
                jobId: `email-preference-${dto.email}-${uniqueJobSuffix()}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    static async createComputeUserMetricsJob(userId: number, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(USER_METRICS_QUEUE),
            JOB_COMPUTE_USER_METRICS,
            { userId },
            {
                jobId: `metrics-${userId}-${Date.now()}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /** Videos go to their own queue, so images and GIFs never wait behind a transcode. */
    static async createProcessMediaJob(dto:MediaJobDto, log: LogTraceCarrier = {}) {
        const queueName = dto.media.media_type === 'VIDEO' ? MEDIA_VIDEO_QUEUE : MEDIA_QUEUE;
        await enqueueJob(QueueHelper.createQueue(queueName),
            JOB_PROCESS_MEDIA,
            dto,
            {
                jobId: `process-media-${dto.media.id}`,
                priority: 10,
                removeOnComplete: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /**
     * Re-encodes one media's thumbnail at the current thumbnail settings. Deduped per media.
     *
     * Its own queue rather than `MEDIA_QUEUE`: the worker caps this one at a global concurrency
     * of 1, so a backfill over a whole user runs strictly one thumbnail after another (across
     * every worker instance) and never holds up upload processing.
     */
    static async createRegenerateMediaThumbnailJob(dto: RegenerateMediaThumbnailJobInput, log: LogTraceCarrier = {}) {
        await QueueHelper.createRegenerateMediaThumbnailJobs([dto], log);
    }

    /**
     * Bulk form for backfills: ONE queue connection (closed afterwards) for the whole batch,
     * where `createQueue` per job would open a Redis connection per media and never close it.
     */
    static async createRegenerateMediaThumbnailJobs(dtos: RegenerateMediaThumbnailJobInput[], log: LogTraceCarrier = {}) {
        if (!dtos.length) return;
        const queue = QueueHelper.createQueue(MEDIA_THUMBNAIL_QUEUE);
        try {
            await enqueueJobs(queue,
                dtos.map((dto) => ({
                    name: JOB_REGENERATE_MEDIA_THUMBNAIL,
                    data: dto,
                    opts: {
                        jobId: `regenerate-media-thumbnail-${dto.media_id}`,
                        removeOnComplete: true,
                        removeOnFail: true,
                        attempts: 3,
                        backoff: { type: 'exponential' as const, delay: 1000 },
                    },
                })),
                log,
            );
        } finally {
            await queue.close();
        }
    }

    /**
     * Re-extracts a finished video's cover at the second the artist picked.
     *
     * On the thumbnail queue for its global concurrency of 1: two cover changes for the same video
     * can never run side by side and race on `previews[0]`. The id is unique per enqueue, NOT
     * deduped per media — a deterministic id would make BullMQ drop a second pick while the first
     * is still waiting, and the cover would end up at the stale second. FIFO order means the last
     * pick is the one that lands.
     */
    static async createSetVideoThumbnailJob(dto: SetVideoThumbnailJobInput, log: LogTraceCarrier = {}) {
        const queue = QueueHelper.createQueue(MEDIA_THUMBNAIL_QUEUE);
        try {
            await enqueueJob(queue, JOB_SET_VIDEO_THUMBNAIL, dto, {
                jobId: `set-video-thumbnail-${dto.media_id}-${Date.now()}`,
                removeOnComplete: true,
                removeOnFail: true,
                // Wider than the default: a busy row (an edit, the AI metadata run) is retried
                // rather than raced, and those take tens of seconds. 3+6+12+24+48s ≈ 1.5min.
                attempts: 6,
                backoff: { type: 'exponential', delay: 3000 },
            }, log);
        } finally {
            await queue.close();
        }
    }

    /**
     * Deletes a storage object a media no longer references — LATER, not now. Pages, the SEO
     * metadata cache and the landing cache hold a media's keys for hours; deleting a replaced
     * cover at once breaks every one of them until they refresh. The worker re-checks the row
     * before deleting, so a key that is referenced again by then is left alone.
     */
    static async createDeleteReplacedMediaObjectJob(
        dto: DeleteReplacedMediaObjectJobInput,
        delayMs: number,
        log: LogTraceCarrier = {},
    ) {
        const queue = QueueHelper.createQueue(MEDIA_THUMBNAIL_QUEUE);
        try {
            await enqueueJob(queue, JOB_DELETE_REPLACED_MEDIA_OBJECT, dto, {
                jobId: `delete-replaced-media-object-${dto.media_id}-${uniqueJobSuffix()}`,
                delay: delayMs,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            }, log);
        } finally {
            await queue.close();
        }
    }

    /**
     * Drops a media's cached SEO metadata from a process that has no handle on the API's cache
     * (the worker). Consumed by the API's media processor, which owns that cache.
     */
    static async createInvalidateMediaSeoCacheJob(dto: InvalidateMediaSeoCacheJobInput, log: LogTraceCarrier = {}) {
        const queue = QueueHelper.createQueue(MEDIA_UPDATE_QUEUE);
        try {
            await enqueueJob(queue, JOB_INVALIDATE_MEDIA_SEO_CACHE, dto, {
                jobId: `invalidate-media-seo-cache-${dto.public_id}-${Date.now()}`,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            }, log);
        } finally {
            await queue.close();
        }
    }

    /**
     * Deletes a folder with more media than a request can delete. One pending run per folder (a
     * second request while it waits is a no-op); a failed run is removed so it can be asked again.
     */
    static async createDeleteUserFolderJob(dto: DeleteUserFolderJobInput, log: LogTraceCarrier = {}) {
        const queue = QueueHelper.createQueue(USER_FOLDERS_QUEUE);
        try {
            await enqueueJob(queue, JOB_DELETE_USER_FOLDER, dto, {
                // Keyed on the batch: one row per request, so a retry of the same job reuses it.
                jobId: `delete-user-folder-${dto.batch_id}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            }, log);
        } finally {
            await queue.close();
        }
    }

    /**
     * Folder-wide batch edit. Every enqueue runs (unique `jobId`) and never retries: a retry would
     * re-resolve and re-write a partly applied batch, so `attempts: 1`.
     */
    static async createUpdateFolderMediaJob(dto: UpdateFolderMediaJobInput, log: LogTraceCarrier = {}) {
        const queue = QueueHelper.createQueue(MEDIA_FOLDER_UPDATE_QUEUE);
        try {
            await enqueueJob(queue, JOB_UPDATE_FOLDER_MEDIA, dto, {
                jobId: `update-folder-media-${dto.batch_id}-${uniqueJobSuffix()}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 1,
            }, log);
        } finally {
            await queue.close();
        }
    }

    static async createUpdateMediaJob(dto: UpdateMediaJobInput, log: LogTraceCarrier = {}) {
        await enqueueJob(QueueHelper.createQueue(MEDIA_UPDATE_QUEUE),
            JOB_UPDATE_MEDIA,
            dto,
            {
                jobId: `update-media-${dto.media_id}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }

    /**
     * Purges an artist's edge-cached public pages, debounced per artist: triggers within
     * `EDGE_PURGE_DEBOUNCE_MS` of each other collapse into one job that runs once they stop.
     *
     * Deduplication (debounce mode: `extend` + `replace` while delayed) plus a UNIQUE jobId, not
     * the usual deterministic jobId. A deterministic id would make BullMQ silently drop a trigger
     * that arrives while that artist's purge is already active, so the change behind it would never
     * be purged. Here the dedup key lives exactly as long as the delay (`ttl` == `delay`), so it has
     * expired by the time the job can become active, and a later trigger always creates a new job.
     * The processor resolves usernames at run time, so a `replace` never loses one.
     *
     * Not gated on the environment: dev and local create the job too, and the processor skips it.
     * That keeps Cloudflare settings out of every process that only enqueues (the worker).
     */
    static async createPurgeArtistEdgeCacheJob(dto: PurgeArtistEdgeCacheJobInput, log: LogTraceCarrier = {}) {
        const queue = QueueHelper.createQueue(EDGE_CACHE_QUEUE);
        try {
            await enqueueJob(queue, JOB_PURGE_ARTIST_EDGE_CACHE, dto, {
                jobId: `edge-purge-artist-${dto.user_id}-${uniqueJobSuffix()}`,
                delay: EDGE_PURGE_DEBOUNCE_MS,
                deduplication: {
                    id: `edge-purge-artist-${dto.user_id}`,
                    ttl: EDGE_PURGE_DEBOUNCE_MS,
                    extend: true,
                    replace: true,
                },
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                // 20 s, 40 s, 80 s: the last retry still lands inside the edge TTL.
                attempts: 4,
                backoff: { type: 'exponential', delay: 20_000 },
            }, log);
        } finally {
            await queue.close();
        }
    }

    /**
     * Purges the homepage's edge-cached HTML (exact URLs, never a prefix), under ONE global debounce:
     * every trigger within `EDGE_PURGE_DEBOUNCE_MS` of the last collapses into a single job. Same
     * unique-jobId + dedup-key design as `createPurgeArtistEdgeCacheJob`, for the same reason.
     */
    static async createPurgeHomepageEdgeCacheJob(dto: PurgeHomepageEdgeCacheJobInput, log: LogTraceCarrier = {}) {
        const queue = QueueHelper.createQueue(EDGE_CACHE_QUEUE);
        try {
            await enqueueJob(queue, JOB_PURGE_HOMEPAGE_EDGE_CACHE, dto, {
                jobId: `edge-purge-homepage-${uniqueJobSuffix()}`,
                delay: EDGE_PURGE_DEBOUNCE_MS,
                deduplication: {
                    id: 'edge-purge-homepage',
                    ttl: EDGE_PURGE_DEBOUNCE_MS,
                    extend: true,
                    replace: true,
                },
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                // 20 s, 40 s, 80 s: the last retry still lands inside the edge TTL.
                attempts: 4,
                backoff: { type: 'exponential', delay: 20_000 },
            }, log);
        } finally {
            await queue.close();
        }
    }

    static async createUpdateProfileStatusJob(dto: UpdateProfileStatusJobInput, log: LogTraceCarrier = {}) {
        const fieldKeys = Object.keys(dto.fields).sort().join('-');
        await enqueueJob(QueueHelper.createQueue(PROFILE_STATUS_QUEUE),
            JOB_UPDATE_PROFILE_STATUS,
            dto,
            {
                jobId: `profile-status-${dto.user_id}-${fieldKeys}`,
                priority: 10,
                removeOnComplete: true,
                removeOnFail: true,
                attempts: 3,
                backoff: { type: 'exponential', delay: 1000 },
            },
            log,
        );
    }
}
