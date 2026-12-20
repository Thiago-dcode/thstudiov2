// ==================== QUEUES (BullMQ) ====================
export const USER_METRICS_QUEUE = 'user-metrics' as const;
export const STRIPE_WEBHOOKS_QUEUE = 'stripe-webhooks' as const;
export const AI_QUEUE = 'ai' as const;
export const AI_MEDIA_QUEUE = 'ai-media' as const;
export const STORAGE_REQUESTS_QUEUE = 'storage-requests' as const;
export const USER_CONTACTS_QUEUE = 'user-contacts' as const;
export const LOCATION_QUEUE = 'location' as const;
export const MAIL_QUEUE = 'mail' as const;
export const LOG_QUEUE = 'log' as const;
export const PLAN_SUBSCRIPTIONS_QUEUE = 'plan-subscriptions' as const;
export const WAIT_LIST_QUEUE = 'wait-list' as const;
export const EMAIL_PREFERENCES_QUEUE = 'email-preferences' as const;
export const USER_NOTIFICATIONS_QUEUE = 'user-notifications' as const;
export const PROFILE_STATUS_QUEUE = 'profile-status' as const;
// Upload processing is split by cost, so a photo never waits behind a video transcode:
// images and GIFs here, videos on `media-video`.
export const MEDIA_QUEUE = 'media' as const;
export const MEDIA_VIDEO_QUEUE = 'media-video' as const;
export const MEDIA_UPDATE_QUEUE = 'media-update' as const;
// Large folder deletes, apart from `media-update` so a long one doesn't hold edits back.
export const USER_FOLDERS_QUEUE = 'user-folders' as const;
// Folder-wide batch edits, apart from `media-update` and `user-folders`: a batch resolves and writes up to
// `MAX_MEDIA_FOLDER_UPDATE` media, so it must not hold single-media edits or folder deletes back.
export const MEDIA_FOLDER_UPDATE_QUEUE = 'media-folder-update' as const;
// Thumbnail regeneration and video cover changes run strictly one job at a time (global
// concurrency 1, set by the worker).
export const MEDIA_THUMBNAIL_QUEUE = 'media-thumbnails' as const;
export const BACKUP_QUEUE = 'backup' as const;
export const ACCOUNT_DELETION_QUEUE = 'account-deletion' as const;
// "Create your first portfolio" invitation drip for artists with no portfolio and no collection.
export const COMPLETE_ACCOUNT_INVITATION_QUEUE = 'complete-account-invitation' as const;
// Cloudflare purges of an artist's cached public pages and of the homepage. Rate-limited per queue
// (shared by every api replica).
export const EDGE_CACHE_QUEUE = 'edge-cache' as const;
// Checks a new user review with the AI before it is shown.
export const USER_REVIEWS_QUEUE = 'user-reviews' as const;
// Generates localized accessibility alt text for uploaded rich-text editor assets.
export const EDITOR_ASSETS_QUEUE = 'editor-assets' as const;

// ==================== JOBS (BullMQ) ====================
export const JOB_COMPUTE_USER_METRICS = 'compute-user-metrics' as const;
export const JOB_STRIPE_WEBHOOK = 'stripe-webhook' as const;
export const JOB_RECORD_LLM_USAGE = 'record-llm-usage' as const;
export const JOB_RECORD_MEDIA_MODERATION = 'record-media-moderation' as const;
export const JOB_GENERATE_ENTITY_METADATA = 'generate-entity-metadata' as const;
export const JOB_GENERATE_SINGLE_ENTITY_METADATA = 'generate-single-entity-metadata' as const;
export const JOB_GENERATE_MEDIA_METADATA = 'generate-media-metadata' as const;
export const JOB_GENERATE_MEDIA_METADATA_AND_NOTIFY = 'generate-media-metadata-and-notify' as const;
export const JOB_CREATE_STORAGE_REQUEST = 'create-storage-request' as const;
export const JOB_CREATE_USER_CONTACT = 'create-user-contact' as const;
export const JOB_CREATE_OR_UPDATE_LOCATION = 'create-or-update-location' as const;
export const JOB_CREATE_OR_UPDATE_USER_NOTIFICATION = 'create-or-update-user-notification' as const;
export const JOB_SEND_MAIL = 'send-mail' as const;
export const JOB_SEND_BATCH_EMAIL = 'send-batch-email' as const;
export const JOB_ERROR_500_MAIL = 'ERROR500MAIL' as const;
export const JOB_FLUSH_LOGS = 'flush-logs' as const;
export const JOB_ON_SUBSCRIPTION_CHANGES = 'on-subscription-changes' as const;
export const JOB_CREATE_WAIT_LIST_ENTRY = 'create-wait-list-entry' as const;
export const JOB_INVITE_WAIT_LIST_BATCH = 'invite-wait-list-batch' as const;
export const JOB_SEND_WAIT_LIST_VALIDATED_EMAIL = 'send-wait-list-validated-email' as const;
export const JOB_VALIDATE_USER_REVIEW = 'validate-user-review' as const;

export const JOB_UPSERT_EMAIL_PREFERENCE_BY_EMAIL = 'upsert-email-preference-by-email' as const;
export const JOB_UPDATE_PROFILE_STATUS = 'update-profile-status' as const;
export const JOB_PROCESS_MEDIA = 'process-media' as const;
export const JOB_UPDATE_MEDIA = 'update-media' as const;
export const JOB_DELETE_USER_FOLDER = 'delete-user-folder' as const;
export const JOB_UPDATE_FOLDER_MEDIA = 'update-folder-media' as const;
export const JOB_REGENERATE_MEDIA_THUMBNAIL = 'regenerate-media-thumbnail' as const;
export const JOB_SET_VIDEO_THUMBNAIL = 'set-video-thumbnail' as const;
export const JOB_DELETE_REPLACED_MEDIA_OBJECT = 'delete-replaced-media-object' as const;
export const JOB_INVALIDATE_MEDIA_SEO_CACHE = 'invalidate-media-seo-cache' as const;export const JOB_DATABASE_BACKUP = 'database-backup' as const;
export const JOB_DELETE_USER_ACCOUNT = 'delete-user-account' as const;
export const JOB_SEND_ACCOUNT_DELETION_WARNING = 'send-account-deletion-warning' as const;
export const JOB_SEND_COMPLETE_ACCOUNT_INVITATION = 'send-complete-account-invitation' as const;
export const JOB_PURGE_ARTIST_EDGE_CACHE = 'purge-artist-edge-cache' as const;
export const JOB_PURGE_HOMEPAGE_EDGE_CACHE = 'purge-homepage-edge-cache' as const;
export const JOB_GENERATE_EDITOR_ASSET_ALT_TEXT = 'generate-editor-asset-alt-text' as const;
