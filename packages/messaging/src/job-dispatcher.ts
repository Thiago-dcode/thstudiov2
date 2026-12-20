import { config } from '@repo/common-lib/config';
import { EDGE_PURGE_DEBOUNCE_MS } from '@repo/common-lib/constants/edge-cache';
import type {
    GenerateEntityMetadataPayload,
    GenerateMediaMetadataInput,
    GenerateSingleEntityMetadataPayload,
} from '@repo/common-lib/types/ai';
import type { PurgeArtistEdgeCacheJobInput, PurgeHomepageEdgeCacheJobInput } from '@repo/common-lib/types/edge-cache';
import type { GenerateEditorAssetAltTextJobInput } from '@repo/common-lib/types/editor-asset';
import type { CreateOrUpdateEmailPreferencePayload } from '@repo/common-lib/types/email-preferences';
import type { CreateLlmTokensUsageInput } from '@repo/common-lib/types/llm-tokens-usage';
import type { CreateOrUpdateLocationPayload } from '@repo/common-lib/types/location';
import type { MailJob } from '@repo/common-lib/types/mail';
import type {
    DeleteReplacedMediaObjectJobInput,
    InvalidateMediaSeoCacheJobInput,
    MediaJobDto,
    RegenerateMediaThumbnailJobInput,
    SetVideoThumbnailJobInput,
    UpdateMediaJobInput,
} from '@repo/common-lib/types/media';
import type { CreateMediaModerationInput } from '@repo/common-lib/types/media-moderation';
import type { UpdateProfileStatusJobInput } from '@repo/common-lib/types/profile-status';
import type { AccountDeletionJobInput, CompleteAccountInvitationJobInput } from '@repo/common-lib/types/user';
import type { CreateUserContactInput } from '@repo/common-lib/types/user-contact';
import type { DeleteUserFolderJobInput, UpdateFolderMediaJobInput } from '@repo/common-lib/types/user-folder';
import type { CreateUserNotificationInput } from '@repo/common-lib/types/user-notification';
import type { ValidateUserReviewJobInput } from '@repo/common-lib/types/user-review';
import type { CreateUserStorageRequestInput } from '@repo/common-lib/types/user-storage-request';
import type {
    CreateWaitListJobInput,
    InviteWaitListBatchJobInput,
    SendWaitListValidatedEmailJobInput,
} from '@repo/common-lib/types/wait-list';
import { Queue, QueueEvents } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { jobProducer } from './config/messaging';
import {
    accountDeletionQueue,
    aiMediaQueue,
    aiQueue,
    BACKUP_QUEUE,
    completeAccountInvitationQueue,
    edgeCacheQueue,
    editorAssetsQueue,
    emailPreferencesQueue,
    JOB_DATABASE_BACKUP,
    locationQueue,
    mailQueue,
    mediaFolderUpdateQueue,
    mediaQueue,
    mediaThumbnailQueue,
    mediaUpdateQueue,
    mediaVideoQueue,
    profileStatusQueue,
    SINGLE_ENTITY_METADATA_DEBOUNCE_MS,
    storageRequestsQueue,
    userContactsQueue,
    userFoldersQueue,
    userMetricsQueue,
    userNotificationsQueue,
    userReviewsQueue,
    waitListQueue,
} from './queues';
import type { EnqueueOptions } from './services/message-service';
import { enqueueJob, type LogTraceCarrier } from './utils/job-trace';

export { SINGLE_ENTITY_METADATA_DEBOUNCE_MS };

/**
 * BullMQ silently drops an `add` whose jobId already exists. `Date.now()` alone collides for jobs
 * added in the same millisecond (one upload records every stored object in one `Promise.all`), so
 * every job that must not be merged with a twin gets a random part too.
 */
const uniqueJobSuffix = () => `${Date.now()}-${randomUUID()}`;

export class JobDispatcher {

    /**
     * Hard-deletes an account past its grace period. Deterministic per user so the daily task can
     * never queue two deletions of the same account; `removeOnFail` so a failed run is retried by
     * the next day's task instead of being blocked by the dead job id.
     */
    static async createDeleteUserAccountJob(dto: AccountDeletionJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(accountDeletionQueue, 'delete-user-account', dto, {
            jobId: `delete-user-account-${dto.user_id}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * The "your account will be deleted in 2 days" email. Deterministic per user; the processor's
     * `deletion_warning_sent_at` stamp is what keeps a later re-enqueue from sending it twice.
     */
    static async createAccountDeletionWarningJob(dto: AccountDeletionJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(accountDeletionQueue, 'send-account-deletion-warning', dto, {
            jobId: `account-deletion-warning-${dto.user_id}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * One "create your first portfolio" invitation email. Deterministic per user and step; the
     * processor's conditional claim on `complete_account_invitation_count` is what keeps a later
     * re-enqueue (or an overlapping run) from sending it twice.
     */
    static async createCompleteAccountInvitationJob(dto: CompleteAccountInvitationJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(completeAccountInvitationQueue, 'send-complete-account-invitation', dto, {
            jobId: `complete-account-invitation-${dto.user_id}-${dto.step}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * Outside Nest DI: same Redis URL shape as `BullModule.forRootAsync`.
     * Retained for queue inspection (`getJob` / `getJobs` in `MediaCleanupTask`), which is not part
     * of `JobProducer`.
     */
    static createQueue(name: string): Queue {
        return new Queue(name, { connection: { url: config().redis.url } });
    }

    /**
     * Runs one database backup now and waits for it, resolving with the worker's return value.
     *
     * Queued rather than called directly: only the worker image ships `pg_dump`. Same job name as
     * the daily scheduler, so it goes through the same processor; the unique id keeps it from being
     * merged with a scheduled run. No retries: the caller is watching and can simply run it again.
     * Rejects when the job fails or does not finish within `timeoutMs` (e.g. no worker running).
     *
     * Stays on BullMQ directly because `JobProducer` has no `waitUntilFinished` / `QueueEvents`.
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
        await jobProducer().enqueue(mailQueue, dto.name, dto.payload, {
            jobId: `mail-${dto.name}-${uniqueJobSuffix()}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            ...(opts?.deduplication ? { deduplication: { id: opts.deduplication.id, ttlMs: opts.deduplication.ttl } } : {}),
            trace: log,
        });
    }

    static async createLlmUsageJob(dto: CreateLlmTokensUsageInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(aiQueue, 'record-llm-usage', dto, {
            jobId: `llm-usage-${dto.user_id}-${uniqueJobSuffix()}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    static async createMediaModerationJob(dto: CreateMediaModerationInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(aiQueue, 'record-media-moderation', dto, {
            jobId: `moderation-${dto.user_id}-${uniqueJobSuffix()}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    static async createGenerateEntityMetadataJob(dto: GenerateEntityMetadataPayload, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(aiQueue, 'generate-entity-metadata', dto, {
            jobId: `entity-metadata-${dto.entity}-${Date.now()}`,
            priority: 20,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * Enqueue SEO generation for one entity. The jobId is deterministic (no timestamp) so bursts
     * targeting the same entity collapse into one generation: BullMQ drops an add whose id is
     * already queued. Pass `{ delay }` (or `{ delayMs }`) for the event debounce window; omit it
     * for the nightly sweep.
     */
    static async createGenerateSingleEntityMetadataJob(
        dto: GenerateSingleEntityMetadataPayload,
        jobOptions?: Omit<EnqueueOptions, 'trace'> & { delay?: number },
        log: LogTraceCarrier = {},
    ) {
        const { delay, delayMs, ...rest } = jobOptions ?? {};
        const resolvedDelayMs = delayMs ?? delay;
        await jobProducer().enqueue(aiQueue, 'generate-single-entity-metadata', dto, {
            jobId: `single-entity-metadata-${dto.entity}-${dto.id}`,
            priority: 20,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            ...rest,
            ...(resolvedDelayMs !== undefined ? { delayMs: resolvedDelayMs } : {}),
            trace: log,
        });
    }

    /**
     * Enqueue SEO generation for one media. The jobId is deterministic (no timestamp) so
     * double-clicks collapse into one generation. removeOnFail so a failed job does not
     * block a later retry.
     */
    static async createGenerateMediaMetadataJob(dto: GenerateMediaMetadataInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(aiMediaQueue, 'generate-media-metadata', dto, {
            jobId: `generate-media-metadata-${dto.media_id}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * Enqueue status update + notification + generate-media-metadata job. Deterministic jobId so
     * double-clicks collapse. removeOnFail so a failed job does not block a later retry.
     */
    static async createGenerateMediaMetadataAndNotifyJob(dto: GenerateMediaMetadataInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(aiMediaQueue, 'generate-media-metadata-and-notify', dto, {
            jobId: `generate-media-metadata-and-notify-${dto.media_id}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    static async createUserContactJob(dto: CreateUserContactInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(userContactsQueue, 'create-user-contact', dto, {
            jobId: `contact-${dto.user_id}-${uniqueJobSuffix()}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    static async createWaitListEntryJob(dto: CreateWaitListJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(waitListQueue, 'create-wait-list-entry', dto, {
            jobId: `wait-list-create-${encodeURIComponent(dto.email.trim().toLowerCase())}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * One job per review: the deterministic id means a review is checked once, and a repeat enqueue
     * is refused by BullMQ instead of paying for a second AI call. Failed jobs are removed so a
     * later attempt is not blocked.
     */
    static async createValidateUserReviewJob(dto: ValidateUserReviewJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(userReviewsQueue, 'validate-user-review', dto, {
            jobId: `user-review-validate-${dto.review_id}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 2000 },
            trace: log,
        });
    }

    /**
     * Generates localized accessibility alt text for an uploaded editor asset. Deterministic per
     * asset so duplicate enqueues collapse into one AI call; `removeOnFail` so a failed run does
     * not block a later retry.
     */
    static async createGenerateEditorAssetAltTextJob(
        dto: GenerateEditorAssetAltTextJobInput,
        log: LogTraceCarrier = {},
    ) {
        await jobProducer().enqueue(editorAssetsQueue, 'generate-editor-asset-alt-text', dto, {
            jobId: `editor-asset-alt-text-${dto.editor_asset_id}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * Deterministic per entry: concurrent validations of the same token (the validation page is
     * server-rendered several times per visit) collapse into one pending job. `removeOnFail` so a
     * failed job doesn't block a later enqueue; the processor's `validated_email_sent_at` check is
     * what keeps a re-enqueue after completion from sending twice.
     */
    static async createWaitListValidatedEmailJob(dto: SendWaitListValidatedEmailJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(waitListQueue, 'send-wait-list-validated-email', dto, {
            jobId: `wait-list-validated-${dto.wait_list_id}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    static async createInviteWaitListBatchJob(dto: InviteWaitListBatchJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(waitListQueue, 'invite-wait-list-batch', dto, {
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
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
        await jobProducer().enqueue(userNotificationsQueue, 'create-or-update-user-notification', dto, {
            jobId: `user-notification-${dto.type}-${dto.entity_id}-${Date.now()}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    static async createOrUpdateLocationJob(dto: CreateOrUpdateLocationPayload, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(locationQueue, 'create-or-update-location', dto, {
            jobId: `location-${uniqueJobSuffix()}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    static async createStorageRequestJob(dto: CreateUserStorageRequestInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(storageRequestsQueue, 'create-storage-request', dto, {
            jobId: `storage-${dto.user_id}-${uniqueJobSuffix()}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    static async createOrUpdateEmailPreferenceJob(dto: CreateOrUpdateEmailPreferencePayload, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(emailPreferencesQueue, 'upsert-email-preference-by-email', dto, {
            jobId: `email-preference-${dto.email}-${uniqueJobSuffix()}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    static async createComputeUserMetricsJob(userId: number, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(userMetricsQueue, 'compute-user-metrics', { userId }, {
            jobId: `metrics-${userId}-${Date.now()}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /** Videos go to their own queue, so images and GIFs never wait behind a transcode. */
    static async createProcessMediaJob(dto: MediaJobDto, log: LogTraceCarrier = {}) {
        const queue = dto.media.media_type === 'VIDEO' ? mediaVideoQueue : mediaQueue;
        await jobProducer().enqueue(queue, 'process-media', dto, {
            jobId: `process-media-${dto.media.id}`,
            priority: 10,
            removeOnComplete: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * Re-encodes one media's thumbnail at the current thumbnail settings. Deduped per media.
     *
     * Its own queue rather than `MEDIA_QUEUE`, so a backfill over a whole user never holds up
     * upload processing; the worker runs a few at a time (`MEDIA_THUMBNAIL_CONCURRENCY`), and every
     * job takes the media's lock, so it never overlaps another job for the same media.
     */
    static async createRegenerateMediaThumbnailJob(dto: RegenerateMediaThumbnailJobInput, log: LogTraceCarrier = {}) {
        await JobDispatcher.createRegenerateMediaThumbnailJobs([dto], log);
    }

    /** Bulk form for backfills: the whole batch in one round trip on the shared producer. */
    static async createRegenerateMediaThumbnailJobs(dtos: RegenerateMediaThumbnailJobInput[], log: LogTraceCarrier = {}) {
        if (!dtos.length) return;
        await jobProducer().enqueueBulk(
            mediaThumbnailQueue,
            dtos.map((dto) => ({
                name: 'regenerate-media-thumbnail',
                payload: dto,
                options: {
                    jobId: `regenerate-media-thumbnail-${dto.media_id}`,
                    removeOnComplete: true,
                    removeOnFail: true,
                    attempts: 3,
                    backoff: { type: 'exponential' as const, delayMs: 1000 },
                },
            })),
            { trace: log },
        );
    }

    /**
     * Re-extracts a finished video's cover at the second the artist picked.
     *
     * `dto.seq` is the `cover_requested_seq` the api claimed for this pick: the worker commits the
     * cover only while it is still the requested one, so the last pick wins whatever order jobs
     * run in, and superseded jobs stay silent. Every job takes the media's lock, so two jobs for
     * one video never run side by side. The id is unique per enqueue, NOT deduped per media: a
     * deterministic id would make BullMQ drop a second pick while the first is still waiting.
     */
    static async createSetVideoThumbnailJob(dto: SetVideoThumbnailJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(mediaThumbnailQueue, 'set-video-thumbnail', dto, {
            jobId: `set-video-thumbnail-${dto.media_id}-${Date.now()}`,
            removeOnComplete: true,
            removeOnFail: true,
            // Wider than the default: a busy row (an edit, the AI metadata run) is retried
            // rather than raced, and those take tens of seconds. 3+6+12+24+48s ≈ 1.5min.
            attempts: 6,
            backoff: { type: 'exponential', delayMs: 3000 },
            trace: log,
        });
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
        await jobProducer().enqueue(mediaThumbnailQueue, 'delete-replaced-media-object', dto, {
            jobId: `delete-replaced-media-object-${dto.media_id}-${uniqueJobSuffix()}`,
            delayMs,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * Drops a media's cached SEO metadata from a process that has no handle on the API's cache
     * (the worker). Consumed by the API's media processor, which owns that cache.
     */
    static async createInvalidateMediaSeoCacheJob(dto: InvalidateMediaSeoCacheJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(mediaUpdateQueue, 'invalidate-media-seo-cache', dto, {
            jobId: `invalidate-media-seo-cache-${dto.public_id}-${Date.now()}`,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * Deletes a folder with more media than a request can delete. One pending run per folder (a
     * second request while it waits is a no-op); a failed run is removed so it can be asked again.
     */
    static async createDeleteUserFolderJob(dto: DeleteUserFolderJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(userFoldersQueue, 'delete-user-folder', dto, {
            // Keyed on the batch: one row per request, so a retry of the same job reuses it.
            jobId: `delete-user-folder-${dto.batch_id}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * Folder-wide batch edit. Every enqueue runs (unique `jobId`) and never retries: a retry would
     * re-resolve and re-write a partly applied batch, so `attempts: 1`.
     */
    static async createUpdateFolderMediaJob(dto: UpdateFolderMediaJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(mediaFolderUpdateQueue, 'update-folder-media', dto, {
            jobId: `update-folder-media-${dto.batch_id}-${uniqueJobSuffix()}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 1,
            trace: log,
        });
    }

    static async createUpdateMediaJob(dto: UpdateMediaJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(mediaUpdateQueue, 'update-media', dto, {
            jobId: `update-media-${dto.media_id}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }

    /**
     * Purges an artist's edge-cached public pages, debounced per artist: triggers within
     * `EDGE_PURGE_DEBOUNCE_MS` of each other collapse into one job that runs once they stop.
     *
     * Deduplication (debounce mode: `extend` + `replace` while delayed) plus a UNIQUE jobId, not
     * the usual deterministic jobId. A deterministic id would make BullMQ silently drop a trigger
     * that arrives while that artist's purge is already active, so the change behind it would never
     * be purged. Here the dedup key lives exactly as long as the delay (`ttlMs` == `delayMs`), so it
     * has expired by the time the job can become active, and a later trigger always creates a new job.
     * The processor resolves usernames at run time, so a `replace` never loses one.
     *
     * Not gated on the environment: local creates the job too, and the processor skips it.
     * That keeps Cloudflare settings out of every process that only enqueues (the worker).
     */
    static async createPurgeArtistEdgeCacheJob(dto: PurgeArtistEdgeCacheJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(edgeCacheQueue, 'purge-artist-edge-cache', dto, {
            jobId: `edge-purge-artist-${dto.user_id}-${uniqueJobSuffix()}`,
            delayMs: EDGE_PURGE_DEBOUNCE_MS,
            deduplication: {
                id: `edge-purge-artist-${dto.user_id}`,
                ttlMs: EDGE_PURGE_DEBOUNCE_MS,
                extend: true,
                replace: true,
            },
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            // 20 s, 40 s, 80 s: the last retry still lands inside the edge TTL.
            attempts: 4,
            backoff: { type: 'exponential', delayMs: 20_000 },
            trace: log,
        });
    }

    /**
     * Purges the homepage's edge-cached HTML (exact URLs, never a prefix), under ONE global debounce:
     * every trigger within `EDGE_PURGE_DEBOUNCE_MS` of the last collapses into a single job. Same
     * unique-jobId + dedup-key design as `createPurgeArtistEdgeCacheJob`, for the same reason.
     */
    static async createPurgeHomepageEdgeCacheJob(dto: PurgeHomepageEdgeCacheJobInput, log: LogTraceCarrier = {}) {
        await jobProducer().enqueue(edgeCacheQueue, 'purge-homepage-edge-cache', dto, {
            jobId: `edge-purge-homepage-${uniqueJobSuffix()}`,
            delayMs: EDGE_PURGE_DEBOUNCE_MS,
            deduplication: {
                id: 'edge-purge-homepage',
                ttlMs: EDGE_PURGE_DEBOUNCE_MS,
                extend: true,
                replace: true,
            },
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            // 20 s, 40 s, 80 s: the last retry still lands inside the edge TTL.
            attempts: 4,
            backoff: { type: 'exponential', delayMs: 20_000 },
            trace: log,
        });
    }

    static async createUpdateProfileStatusJob(dto: UpdateProfileStatusJobInput, log: LogTraceCarrier = {}) {
        const fieldKeys = Object.keys(dto.fields).sort().join('-');
        await jobProducer().enqueue(profileStatusQueue, 'update-profile-status', dto, {
            jobId: `profile-status-${dto.user_id}-${fieldKeys}`,
            priority: 10,
            removeOnComplete: true,
            removeOnFail: true,
            attempts: 3,
            backoff: { type: 'exponential', delayMs: 1000 },
            trace: log,
        });
    }
}
