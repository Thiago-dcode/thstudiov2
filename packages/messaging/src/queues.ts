import {
    ACCOUNT_DELETION_QUEUE,
    AI_MEDIA_QUEUE,
    AI_QUEUE,
    BACKUP_QUEUE,
    COMPLETE_ACCOUNT_INVITATION_QUEUE,
    EDGE_CACHE_QUEUE,
    EDITOR_ASSETS_QUEUE,
    EMAIL_PREFERENCES_QUEUE,
    JOB_COMPUTE_USER_METRICS,
    JOB_CREATE_OR_UPDATE_LOCATION,
    JOB_CREATE_OR_UPDATE_USER_NOTIFICATION,
    JOB_CREATE_STORAGE_REQUEST,
    JOB_CREATE_USER_CONTACT,
    JOB_CREATE_WAIT_LIST_ENTRY,
    JOB_DATABASE_BACKUP,
    JOB_DELETE_USER_ACCOUNT,
    JOB_DELETE_USER_FOLDER,
    JOB_FLUSH_LOGS,
    JOB_ERROR_500_MAIL,
    JOB_ON_SUBSCRIPTION_CHANGES,
    JOB_SEND_BATCH_EMAIL,
    JOB_SEND_MAIL,
    JOB_STRIPE_WEBHOOK,
    JOB_GENERATE_EDITOR_ASSET_ALT_TEXT,
    JOB_GENERATE_ENTITY_METADATA,
    JOB_GENERATE_MEDIA_METADATA,
    JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY,
    JOB_GENERATE_SINGLE_ENTITY_METADATA,
    JOB_INVALIDATE_MEDIA_SEO_CACHE,
    JOB_INVITE_WAIT_LIST_BATCH,
    JOB_PROCESS_MEDIA,
    JOB_PURGE_ARTIST_EDGE_CACHE,
    JOB_PURGE_HOMEPAGE_EDGE_CACHE,
    JOB_RECORD_LLM_USAGE,
    JOB_RECORD_MEDIA_MODERATION,
    JOB_SEND_ACCOUNT_DELETION_WARNING,
    JOB_SEND_COMPLETE_ACCOUNT_INVITATION,
    JOB_SEND_WAIT_LIST_VALIDATED_EMAIL,
    JOB_UPDATE_FOLDER_MEDIA,
    JOB_UPDATE_MEDIA,
    JOB_UPDATE_PROFILE_STATUS,
    JOB_UPSERT_EMAIL_PREFERENCE_BY_EMAIL,
    JOB_VALIDATE_USER_REVIEW,
    LOCATION_QUEUE,
    LOG_QUEUE,
    MAIL_QUEUE,
    MEDIA_FOLDER_UPDATE_QUEUE,
    MEDIA_QUEUE,
    MEDIA_THUMBNAIL_QUEUE,
    MEDIA_UPDATE_QUEUE,
    MEDIA_VIDEO_QUEUE,
    PLAN_SUBSCRIPTIONS_QUEUE,
    PROFILE_STATUS_QUEUE,
    STRIPE_WEBHOOKS_QUEUE,
    STORAGE_REQUESTS_QUEUE,
    USER_CONTACTS_QUEUE,
    USER_FOLDERS_QUEUE,
    USER_METRICS_QUEUE,
    USER_NOTIFICATIONS_QUEUE,
    USER_REVIEWS_QUEUE,
    WAIT_LIST_QUEUE,
} from '@repo/common-lib/constants/queues';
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
import type { EmailDriverOptions, Error500MailPayload } from '@repo/common-lib/types/mail';
import type {
    InvalidateMediaSeoCacheJobInput,
    MediaJobDto,
    MediaThumbnailJobs,
    UpdateMediaJobInput,
} from '@repo/common-lib/types/media';
import type { CreateMediaModerationInput } from '@repo/common-lib/types/media-moderation';
import type { SubscriptionChangesJobData } from '@repo/common-lib/types/plan-subscription';
import type { StripeWebhookJobInput } from '@repo/common-lib/types/stripe-webhook';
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
// The handle only: `define-queue` loads no driver, so importing this opens nothing.
import { defineQueue } from './services/message-service';

export * from '@repo/common-lib/constants/queues';

/**
 * How long a single-entity SEO job waits before running. Acts as a debounce window: repeated triggers
 * for the same entity within it collapse into one generation.
 */
export const SINGLE_ENTITY_METADATA_DEBOUNCE_MS = 60_000;

export type AccountDeletionJobs = {
    [JOB_DELETE_USER_ACCOUNT]: AccountDeletionJobInput;
    [JOB_SEND_ACCOUNT_DELETION_WARNING]: AccountDeletionJobInput;
};
export const accountDeletionQueue = defineQueue<AccountDeletionJobs>(ACCOUNT_DELETION_QUEUE);

export type CompleteAccountInvitationJobs = {
    [JOB_SEND_COMPLETE_ACCOUNT_INVITATION]: CompleteAccountInvitationJobInput;
};
export const completeAccountInvitationQueue = defineQueue<CompleteAccountInvitationJobs>(
    COMPLETE_ACCOUNT_INVITATION_QUEUE,
);

export type MailJobs = {
    [JOB_SEND_MAIL]: EmailDriverOptions;
    [JOB_SEND_BATCH_EMAIL]: EmailDriverOptions[];
    [JOB_ERROR_500_MAIL]: Error500MailPayload;
};
export const mailQueue = defineQueue<MailJobs>(MAIL_QUEUE);

export type AiJobs = {
    [JOB_RECORD_LLM_USAGE]: CreateLlmTokensUsageInput;
    [JOB_RECORD_MEDIA_MODERATION]: CreateMediaModerationInput;
    [JOB_GENERATE_ENTITY_METADATA]: GenerateEntityMetadataPayload;
    [JOB_GENERATE_SINGLE_ENTITY_METADATA]: GenerateSingleEntityMetadataPayload;
};
export const aiQueue = defineQueue<AiJobs>(AI_QUEUE);

export type AiMediaJobs = {
    [JOB_GENERATE_MEDIA_METADATA]: GenerateMediaMetadataInput;
    [JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY]: GenerateMediaMetadataInput;
};
export const aiMediaQueue = defineQueue<AiMediaJobs>(AI_MEDIA_QUEUE);

export type UserContactsJobs = {
    [JOB_CREATE_USER_CONTACT]: CreateUserContactInput;
};
export const userContactsQueue = defineQueue<UserContactsJobs>(USER_CONTACTS_QUEUE);

export type WaitListJobs = {
    [JOB_CREATE_WAIT_LIST_ENTRY]: CreateWaitListJobInput;
    [JOB_SEND_WAIT_LIST_VALIDATED_EMAIL]: SendWaitListValidatedEmailJobInput;
    [JOB_INVITE_WAIT_LIST_BATCH]: InviteWaitListBatchJobInput;
};
export const waitListQueue = defineQueue<WaitListJobs>(WAIT_LIST_QUEUE);

export type UserReviewsJobs = {
    [JOB_VALIDATE_USER_REVIEW]: ValidateUserReviewJobInput;
};
export const userReviewsQueue = defineQueue<UserReviewsJobs>(USER_REVIEWS_QUEUE);

export type EditorAssetsJobs = {
    [JOB_GENERATE_EDITOR_ASSET_ALT_TEXT]: GenerateEditorAssetAltTextJobInput;
};
export const editorAssetsQueue = defineQueue<EditorAssetsJobs>(EDITOR_ASSETS_QUEUE);

export type UserNotificationsJobs = {
    [JOB_CREATE_OR_UPDATE_USER_NOTIFICATION]: CreateUserNotificationInput;
};
export const userNotificationsQueue = defineQueue<UserNotificationsJobs>(USER_NOTIFICATIONS_QUEUE);

export type LocationJobs = {
    [JOB_CREATE_OR_UPDATE_LOCATION]: CreateOrUpdateLocationPayload;
};
export const locationQueue = defineQueue<LocationJobs>(LOCATION_QUEUE);

export type StorageRequestsJobs = {
    [JOB_CREATE_STORAGE_REQUEST]: CreateUserStorageRequestInput;
};
export const storageRequestsQueue = defineQueue<StorageRequestsJobs>(STORAGE_REQUESTS_QUEUE);

export type EmailPreferencesJobs = {
    [JOB_UPSERT_EMAIL_PREFERENCE_BY_EMAIL]: CreateOrUpdateEmailPreferencePayload;
};
export const emailPreferencesQueue = defineQueue<EmailPreferencesJobs>(EMAIL_PREFERENCES_QUEUE);

export type UserMetricsJobs = {
    [JOB_COMPUTE_USER_METRICS]: { userId: number };
};
export const userMetricsQueue = defineQueue<UserMetricsJobs>(USER_METRICS_QUEUE);

/** process-media: images on `media`, videos on `media-video`, the same job on both. */
export type MediaProcessingJobs = {
    [JOB_PROCESS_MEDIA]: MediaJobDto;
};
export const mediaQueue = defineQueue<MediaProcessingJobs>(MEDIA_QUEUE);
export const mediaVideoQueue = defineQueue<MediaProcessingJobs>(MEDIA_VIDEO_QUEUE);

/**
 * The media thumbnail queue (cover re-extraction, thumbnail regeneration, delayed deletes of
 * replaced objects), declared once. `JobDispatcher` produces into it and the worker consumes it,
 * both through the message service.
 */
export const mediaThumbnailQueue = defineQueue<MediaThumbnailJobs>(MEDIA_THUMBNAIL_QUEUE);

export type MediaUpdateJobs = {
    [JOB_INVALIDATE_MEDIA_SEO_CACHE]: InvalidateMediaSeoCacheJobInput;
    [JOB_UPDATE_MEDIA]: UpdateMediaJobInput;
};
export const mediaUpdateQueue = defineQueue<MediaUpdateJobs>(MEDIA_UPDATE_QUEUE);

export type UserFoldersJobs = {
    [JOB_DELETE_USER_FOLDER]: DeleteUserFolderJobInput;
};
export const userFoldersQueue = defineQueue<UserFoldersJobs>(USER_FOLDERS_QUEUE);

export type MediaFolderUpdateJobs = {
    [JOB_UPDATE_FOLDER_MEDIA]: UpdateFolderMediaJobInput;
};
export const mediaFolderUpdateQueue = defineQueue<MediaFolderUpdateJobs>(MEDIA_FOLDER_UPDATE_QUEUE);

export type EdgeCacheJobs = {
    [JOB_PURGE_ARTIST_EDGE_CACHE]: PurgeArtistEdgeCacheJobInput;
    [JOB_PURGE_HOMEPAGE_EDGE_CACHE]: PurgeHomepageEdgeCacheJobInput;
};
export const edgeCacheQueue = defineQueue<EdgeCacheJobs>(EDGE_CACHE_QUEUE);

export type ProfileStatusJobs = {
    [JOB_UPDATE_PROFILE_STATUS]: UpdateProfileStatusJobInput;
};
export const profileStatusQueue = defineQueue<ProfileStatusJobs>(PROFILE_STATUS_QUEUE);

/** The daily database backup (`scheduleDatabaseBackup`). */
export type BackupJobs = {
    [JOB_DATABASE_BACKUP]: Record<string, never>;
};
export const backupQueue = defineQueue<BackupJobs>(BACKUP_QUEUE);

/** The shared log buffer's flush, every 5 s (`scheduleLogFlush`). */
export type LogJobs = {
    [JOB_FLUSH_LOGS]: Record<string, never>;
};
export const logQueue = defineQueue<LogJobs>(LOG_QUEUE);

export type StripeWebhookJobs = {
    [JOB_STRIPE_WEBHOOK]: StripeWebhookJobInput;
};
export const stripeWebhooksQueue = defineQueue<StripeWebhookJobs>(STRIPE_WEBHOOKS_QUEUE);

export type PlanSubscriptionsJobs = {
    [JOB_ON_SUBSCRIPTION_CHANGES]: SubscriptionChangesJobData;
};
export const planSubscriptionsQueue = defineQueue<PlanSubscriptionsJobs>(PLAN_SUBSCRIPTIONS_QUEUE);
