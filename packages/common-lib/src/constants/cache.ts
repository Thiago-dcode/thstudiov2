// ==================== CACHE KEYS ====================
// Plans
// `v2`: plans gained `unique_identifier` and prices gained `is_active` (2026-11-26). Old-shape
// entries would read as "no purchasable price", so a versioned prefix retires them all at once.
export const CACHE_KEY_PLANS = 'plans_v2' as const;
export const CACHE_KEY_FREE_PLAN = 'free-plan_v2' as const;
export const CACHE_KEY_ACTIVE_PLAN = (userId: number | string) => `active_plan_v2_${userId}` as const;
export const CACHE_KEY_ACTIVE_PLANS_BASE = 'active-plans-base_v2' as const;

// Subscriptions
export const CACHE_KEY_ACTIVE_SUBSCRIPTION = (userId: number | string) => `active_subscription_${userId}` as const;

// User extra data
export const CACHE_KEY_USER_EXTRA_DATA = (userId: number | string) => `user-extra-data-${userId}` as const;

// Profile status
export const CACHE_KEY_PROFILE_STATUS = (userId: number | string) =>
  `profile-status-${userId}` as const;

// Categories
export const CACHE_KEY_USER_CATEGORIES = (userId: number | string) => `user_categories_${userId}` as const;
/**
 * All active public categories (`is_internal_only = false`) as CategoryBase without thumbnail
 * (canonical English names). `v3`: journal categories were merged and deleted (2026-12-19), `v2`: payload gained `is_internal_only`; a versioned key
 * retires old entries immediately so stale shapes never mix with admin or public reads.
 */
export const CACHE_KEY_ACTIVE_CATEGORIES = 'active_categories_v3' as const;
/**
 * All active categories including `is_internal_only = true` (admin-only). Kept under a separate key
 * so internal-only categories can never leak into `CACHE_KEY_ACTIVE_CATEGORIES`.
 */
export const CACHE_KEY_ACTIVE_CATEGORIES_ADMIN = 'active_categories_admin_v3' as const;

/** Per-entity SEO metadata cache (language is appended per request via `append_language`). */
// `v2`: the payload gained `title`/`description` and a share-ready-aware `noindex` (2026-09-27).
// A versioned prefix retires every old-shape entry at once instead of serving it for the TTL.
// `v3`: `canonical_path` moved from `/artists/{u}/…` to the root `/{u}/…` (artist-root-urls).
export const CACHE_KEY_PORTFOLIO_SEO = (userId: number, slug: string) => `seo_v3_portfolio_${userId}_${slug}` as const;
export const CACHE_KEY_COLLECTION_SEO = (userId: number, slug: string) => `seo_v3_collection_${userId}_${slug}` as const;
export const CACHE_KEY_SERVICE_SEO = (userId: number, slug: string) => `seo_v3_service_${userId}_${slug}` as const;
// Media `v3`: `noindex` can be `'follow'` (public but no text to show), 2026-11-24.
// Media `v4`: root `canonical_path` (`/{u}/media/{id}`), artist-root-urls.
export const CACHE_KEY_MEDIA_SEO = (publicId: string) => `seo_v4_media_${publicId}` as const;
/**
 * Whether an owner already holds a live media with a content fingerprint. Dropped whenever such a
 * media is created or tombstoned, so the TTL only bounds how long an unchanged answer is reused.
 */
export const CACHE_KEY_MEDIA_DUPLICATE = (userId: number, contentHash: string) =>
  `media_duplicate_v1_${userId}_${contentHash}` as const;
export const MEDIA_DUPLICATE_CACHE_TTL = 1000 * 60 * 60 * 24 * 30;
/** SEO metadata is served to crawlers and changes rarely — cache a full day. */
export const SEO_METADATA_CACHE_TTL = 1000 * 60 * 60 * 24;
/**
 * Minimum days between AI SEO regenerations of the SAME entity. Content that has never been
 * generated is exempt, so new work is still written immediately; this only throttles rewrites.
 *
 * Rewriting on every edit costs tokens for near-identical copy and — because the SEO write bumps
 * `updated_at`, which the sitemap emits as `lastmod` — tells Google a page changed when it barely
 * did. Google discounts `lastmod` it finds unreliable, so the churn erodes a signal we depend on.
 */
export const SEO_REGENERATION_MIN_INTERVAL_DAYS = 3;
export const CACHE_KEY_CATEGORY_TRANSLATION = (
  categoryId: number | string,
  languageCode: string,
) => `category_translation_${categoryId}_${languageCode}` as const;
export const CACHE_KEY_USER_PUBLIC_ID = (userId: number | string) => `user_public_id_${userId}` as const;
/** Pending account-deletion confirmation code (hashed) for a user. */
export const CACHE_KEY_ACCOUNT_DELETION_CODE = (userId: number) => `account_deletion_code_${userId}` as const;
/** Set when a deletion code is sent; blocks another for the resend cooldown, even after a burn. */
export const CACHE_KEY_ACCOUNT_DELETION_CODE_COOLDOWN = (userId: number) => `account_deletion_code_cooldown_${userId}` as const;
/** `{ count, window_ends_at }`: deletion codes sent in the current 24h window. */
export const CACHE_KEY_ACCOUNT_DELETION_CODES_SENT = (userId: number) => `account_deletion_codes_sent_${userId}` as const;
export const CACHE_KEY_USERNAME_EXISTS = (username: string) => `username_exists_${username}` as const;

// User notifications
/**
 * The entity preview attached to a notification. Keyed per notification rather than per entity:
 * a notification is rewritten (and this key dropped) every time its entity changes in a way that
 * warrants notifying again, so the preview it shows is refreshed on the same beat.
 */
export const CACHE_KEY_USER_NOTIFICATION_PAYLOAD = (
  notificationId: number | string,
) => `user_notification_payload_${notificationId}` as const;
/**
 * Ceiling for a payload whose notification is not rewritten again - a `NEW_CONTACT`, for instance,
 * is written once, so nothing but this TTL will pick up a later change to the contact.
 */
export const USER_NOTIFICATION_PAYLOAD_CACHE_TTL = 1000 * 60 * 60 * 24 * 7;

// Roles
export const CACHE_KEY_ROLES_ALL = 'roles_all' as const;
export const CACHE_KEY_ROLE_BY_NAME = (name: string) =>
  `role_name_${name}` as const;

// Portfolios
/**
 * The landing's featured portfolio: one shared entry, no language suffix. Dropped by PortfolioService
 * writes of the featured portfolio and again by the homepage purge job.
 */
export const CACHE_KEY_FEATURED_PORTFOLIO = 'portfolio-featured' as const;

// Layouts
export const CACHE_KEY_LAYOUTS_ALL = 'layouts_all' as const;
export const CACHE_KEY_LAYOUT_BY_NAME = (name: string) =>
  `layout_name_${name}` as const;
