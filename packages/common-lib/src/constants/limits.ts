import { MimeTypes } from "../types/general";
import { EnumType } from "./enums";

// ==================== APP CONFIGURATION ====================
export const FUNNEL_LAST_STEP = 4;
/** How long an emailed 2FA code stays valid. */
export const TWOFA_CODE_TTL_MINUTES = 10;
/** How long an emailed account-deletion confirmation code stays valid. */
export const ACCOUNT_DELETION_CODE_TTL_MINUTES = 10;
/** Wrong guesses allowed on one account-deletion code before it is burned. */
export const MAX_ACCOUNT_DELETION_CODE_ATTEMPTS = 5;
/** Deletion codes one account may be sent per day: caps guesses at 25/day even with a stolen session. */
export const MAX_ACCOUNT_DELETION_CODES_PER_DAY = 5;
/** Minimum wait between two 2FA codes asked for on purpose ("resend"), so the inbox can't be flooded. */
export const TWOFA_RESEND_COOLDOWN_SECONDS = 60;
/**
 * A pending 2FA code is reused on a new login instead of emailing another, so the code the user
 * already has keeps working. Below this much remaining life a fresh code is sent instead, so the
 * user never lands on the 2FA page with a code about to die.
 */
export const TWOFA_MIN_REUSE_SECONDS = 120;
/**
 * How long a sign-in lasts: the API's JWT and `user_sessions.expires_at`, and the web session
 * cookie that mirrors them. One value so the cookie never outlives (or dies before) the token.
 */
export const USER_SESSION_TTL_DAYS = 30;
/** Most subfolders one media folder can hold directly (nested folders don't count towards it). */
export const MAX_CHILD_FOLDERS = 100;
/** Longest folder name a user can type (the column allows more, the UI doesn't need it). */
export const FOLDER_NAME_MAX_CHARS = 100;
export const ALLOWED_IMAGE_FILE_TYPES: MimeTypes[] = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const ALLOWED_VIDEO_FILE_TYPES: MimeTypes[] = ['video/mp4', 'video/quicktime', 'video/mpeg'];
export const ALLOWED_FILE_TYPES = [...ALLOWED_IMAGE_FILE_TYPES, ...ALLOWED_VIDEO_FILE_TYPES];

/**
 * Single source of truth for the image upload cap. Enforced at every layer that touches an
 * upload (browser selection, the Next proxy routes/server actions and the API's multer config)
 * so a rejection always carries the same number. Lossless PNG photos routinely land in the
 * 15-25MB range, which is why this sits well above a typical JPEG.
 */
export const MAX_IMAGE_UPLOAD_MB = 25;
export const MAX_IMAGE_UPLOAD_BYTES = MAX_IMAGE_UPLOAD_MB * 1024 * 1024;
/**
 * Ceiling on a STORED image or GIF, whatever compression level was asked for. The level decides
 * how far under this an upload lands; this only bounds the worst case, so a 25MB lossless PNG
 * cannot be stored at near its upload size just because the user picked VERY_LOW.
 *
 * It is a bound on the size the ratio is measured against, not on the ratio's result — see
 * `CompressService.getSizeCompressed`. Applied the other way round it silently flattens the whole
 * level ladder: every source above `cap / 0.95` produced the identical target at all five levels,
 * so the same 18MB GIF came out byte-for-byte identical at VERY_LOW and at HIGH.
 *
 * Video has no equivalent — its budget is bitrate x duration, derived inside `optimizeVideo`.
 */
export const MAX_COMPRESSED_IMAGE_MB = 10;
export const MAX_COMPRESSED_IMAGE_BYTES = MAX_COMPRESSED_IMAGE_MB * 1024 * 1024;
/**
 * Videos go from the browser straight to S3 through a presigned URL, so nginx and Next body
 * limits do not apply to them. A raw phone clip is 10-20 Mbps, so 1000MB is several minutes of
 * 1080p; the worker transcodes it down to a delivery bitrate, and needs temp disk for roughly
 * twice the source while it does.
 */
export const MAX_VIDEO_UPLOAD_MB = 1000;
export const MAX_VIDEO_UPLOAD_BYTES = MAX_VIDEO_UPLOAD_MB * 1024 * 1024;
/**
 * Videos over this are rejected, never trimmed — silently cutting someone's footage is data
 * loss they did not ask for. Checked in the browser (`HTMLVideoElement.duration`) so the user
 * finds out in a second rather than after a huge upload, and again in the worker's ffprobe
 * pass, which is the only place that cannot be bypassed.
 *
 * At the byte cap, ten minutes is ~13 Mbps, about what a phone records at 1080p.
 */
export const MAX_VIDEO_DURATION_SECONDS = 600;
/**
 * How much of a video its preview clip covers. A source already this short is its own preview,
 * so no second object is encoded or stored for it.
 *
 * Ten seconds is long enough to show what a piece is without becoming a substitute for opening
 * it, and it bounds the extra encode: the clip costs ten seconds of libx264 whether the source
 * runs fifteen seconds or the full {@link MAX_VIDEO_DURATION_SECONDS}.
 */
export const PREVIEW_MAX_DURATION_SECONDS = 10;
/**
 * How many stills are sampled from a video. Each one is BOTH a stored object and an image in the
 * vision request, so this is the single knob that prices video moderation and video SEO — raising
 * it costs storage and tokens on every upload, and the marginal frame buys progressively less
 * coverage than the one before it.
 *
 * Frame 0 doubles as the media's thumbnail, so the count is stills, not extra objects. It is also
 * the only one of them encoded for human eyes: frames 1..N are model input, and are stored at
 * `VIDEO_SAMPLE_FRAME_TARGET_BYTES` rather than a thumbnail's budget. That is what keeps this
 * number cheap enough to raise.
 */
export const VIDEO_PREVIEW_FRAMES = 10;
/**
 * Where those frames are taken from, as percentages of the video: 0 is the first frame, 100 the
 * last. Spread evenly from the start, so the count alone decides the spacing — 3 frames sample
 * 0/33/67, 5 sample 0/20/40/60/80.
 */
export const VIDEO_PREVIEW_FRAME_PERCENTAGES = Array.from(
  { length: VIDEO_PREVIEW_FRAMES },
  (_, index) => (index * 100) / VIDEO_PREVIEW_FRAMES,
);
export const STRIKES_TO_BAN = 3;
/**
 * A video's metadata call analyzes {@link PREVIEW_MAX_DURATION_SECONDS} worth of frames instead
 * of one still, so it costs more AI credits than an image/GIF generation.
 */
export const VIDEO_METADATA_AI_CREDITS = 3;
export const IMAGE_METADATA_AI_CREDITS = 1;
/**
 * AI credit weight per LLM usage type. Only user-initiated generation is here; platform-driven
 * background SEO (portfolio/collection/service/user metadata crons) is billed to the platform,
 * not the artist, so it is intentionally absent instead of weighted at 0.
 *
 * {@link CREDIT_CONSUMING_LLM_USAGE_TYPES} is derived from these keys, so the two can never drift.
 */
export const AI_CREDIT_COST_BY_LLM_USAGE_TYPE = {
  GENERATE_MEDIA_METADATA: IMAGE_METADATA_AI_CREDITS,
  GENERATE_MEDIA_METADATA_VIDEO: VIDEO_METADATA_AI_CREDITS,
} satisfies Partial<Record<EnumType<'LLM_USAGE_TYPE'>, number>>;
/**
 * LLM usage types that count against a user's AI credit quota. See
 * {@link AI_CREDIT_COST_BY_LLM_USAGE_TYPE} for the per-type weight.
 */
export const CREDIT_CONSUMING_LLM_USAGE_TYPES = Object.keys(
  AI_CREDIT_COST_BY_LLM_USAGE_TYPE,
) as EnumType<'LLM_USAGE_TYPE'>[];
export const MAX_MEDIA_UPLOAD_FILES = 50;
export const MAX_USERNAME_RESET = 2;
/**
 * How long a username stays reserved for its previous owner after they change it. During the window
 * nobody else can claim it, the owner can take it back, and its old URLs redirect to the new one.
 */
export const USERNAME_RESERVATION_DAYS = 90;
export const MAX_PASSWORD_RESET = 3;
export const MAX_COLLECTION_ITEMS = 45;
export const MAX_PORTFOLIO_ITEMS = 125;
/** Per-type category caps for a portfolio; the combined total is their sum. */
export const MAX_DISCIPLINES_PORTFOLIO = 3;
export const MAX_STYLES_PORTFOLIO = 3;
export const MAX_CATEGORIES_PORTFOLIO =
  MAX_DISCIPLINES_PORTFOLIO + MAX_STYLES_PORTFOLIO;
/** Categories a user can pick for their profile (disciplines and art styles share the budget). */
export const MAX_CATEGORIES_USER = 3;
/**
 * Categories one journal entry must carry: at least the min, at most the max. The API validates it
 * on create and on any update that sends `category_ids`, and the Atelier editor enforces the same
 * range, so both import these and never hard-code the numbers.
 */
export const JOURNAL_MIN_CATEGORIES = 1;
export const JOURNAL_MAX_CATEGORIES = 2;
/**
 * Images in a journal body (the Tiptap editor). Enforced in the browser, in the presign DTO and on
 * the real uploaded object, so a rejection always carries the same number. GIF is excluded: the
 * stored copy is re-encoded to WebP, which would flatten an animation to its first frame.
 */
export const EDITOR_IMAGE_MAX_MB = 10;
export const EDITOR_IMAGE_MAX_BYTES = EDITOR_IMAGE_MAX_MB * 1024 * 1024;
export const ALLOWED_EDITOR_IMAGE_FILE_TYPES: MimeTypes[] = ['image/jpeg', 'image/png', 'image/webp'];
/** Longest `title` kept on a saved editor image node. */
export const EDITOR_IMAGE_TITLE_MAX_CHARS = 250;
/** Horizontal placement of an editor image node; no value renders left (the default). */
export const EDITOR_IMAGE_ALIGNMENTS = ['left', 'center', 'right'] as const;
export type EditorImageAlignment = (typeof EDITOR_IMAGE_ALIGNMENTS)[number];
/** Largest display width/height (px) an author may set by resizing an image node. */
export const EDITOR_IMAGE_MAX_DISPLAY_PX = 4096;
/** Image nodes one journal body may hold. */
export const MAX_JOURNAL_IMAGES = 30;
/**
 * `journal_assets` (pivot) rows one journal may hold: twice the body cap, leaving room for uploads
 * that are not referenced yet (a save deletes the unreferenced ones).
 */
export const JOURNAL_ASSET_MAX_PER_JOURNAL = 60;
/**
 * Values of `editor_assets.type`. A plain varchar validated here, not a pg enum, so adding a type
 * (video, file) is a code change only.
 */
export const EDITOR_ASSET_TYPES = ['image'] as const;
/**
 * Disciplines, art styles and techniques an artist can pick for one media (one shared budget —
 * roughly a discipline or two, a style, and how it was shot). Tags are never picked: the AI
 * assigns those, see `MAX_TAGS_MEDIA`.
 */
export const MAX_CATEGORIES_MEDIA = 5;
/** Max TECHNIQUE categories the AI assigns on its own (camera angle, framing, depth…). */
export const MAX_TECHNIQUES_MEDIA = 3;
/** Max LLM-assigned content TAGS per media (bounds the pivot + JSON-LD keywords array). */
export const MAX_TAGS_MEDIA = 8;
/**
 * Upper bound on one `PATCH /media/batch` edit. The list is the media the artist picked, and a
 * categories change rewrites each one's pivot rows one after another, so it goes no higher.
 */
export const MAX_MEDIA_UPDATE_BATCH = 100;
/**
 * Upper bound on one `POST /ai/media/metadata` batch. Metadata spends credits per item, so the
 * list stays smaller than an edit batch.
 */
export const MAX_MEDIA_METADATA_BATCH = 20;
/**
 * Upper bound on one `POST /media/delete-many` batch. Each delete removes the media's storage
 * folder and runs its own cleanup, and the API does them one after another, so this is smaller
 * than an edit batch.
 */
export const MAX_MEDIA_DELETE_BATCH = 50;
/**
 * Upper bound on the eligible media of one folder media edit (`PATCH users/:id/folders/:public_id/media/batch`).
 * The request only enqueues the edit; the job checks this cap before it writes anything. A folder
 * over the cap writes nothing and ends its batch as `error` with `TOO_MANY_MEDIA` (the batch gets its
 * start and end notifications), not a rejection at request time.
 */
export const MAX_MEDIA_FOLDER_UPDATE = 500;
/**
 * A folder media batch still `loading` this long after it was queued is read as `error`: its job was
 * lost (a stalled or crashed worker), so its notification must not spin forever.
 */
export const BATCH_MEDIA_UPDATE_STALE_AFTER_MS = 60 * 60 * 1000;
/** Most media moved to another folder in one request. */
export const MAX_MEDIA_MOVE_BATCH = 100;
/** Ids one owner media list read (`GET /users/:id/media?ids[]=`) may ask for. */
export const MAX_MEDIA_IDS_FILTER = 50;
/**
 * Platform-wide currency for service prices. Services have no per-listing currency column, so the
 * visible price symbol AND the JSON-LD `Offer.priceCurrency` both derive from here — keep them in
 * sync (Google penalizes a structured-data price that doesn't match the visible one).
 */
export const PLATFORM_CURRENCY = "EUR";
export const PLATFORM_CURRENCY_SYMBOL = "€";
/** Postgres `real` (4-byte float) tops out around 3.4e38; keep prices well under that and sane for a service listing. */
export const MAX_SERVICE_PRICE = 999999.99;
export const MIN_COLUMN_BASE_COLUMNS = 1;
export const MAX_COLUMN_BASE_COLUMNS = 12;
/** Item options a freshly configured layout starts with (titles hidden). */
export const DEFAULT_LAYOUT_ITEMS_CONFIG = { show_title: false } as const;
/**
 * COLUMN_BASE is responsive: the configured column count is the desktop
 * maximum, and smaller viewports are capped so cells never get too small.
 */
export const COLUMN_BASE_RESPONSIVE_CAPS = {
  /** < 768px */
  mobile: 2,
  /** 768px – 1279px */
  tablet: 4,
  /** >= 1280px (full configured count, up to MAX_COLUMN_BASE_COLUMNS) */
  desktop: MAX_COLUMN_BASE_COLUMNS,
} as const;

// Ban duration in days based on ban_count. null = permanent ban.
export const BAN_DURATION_DAYS: Record<number, number | null> = {
  1: 3,    // 3 days
  2: 7,    // 1 week
  3: 14,   // 2 weeks
  4: 30,   // 1 month
};
export const PERMANENT_BAN_THRESHOLD = 5;

/** Days between a self-service account deletion request and the hard delete. */
export const ACCOUNT_DELETION_GRACE_DAYS = 15;
/** Days before the hard delete that the "your account will be deleted" warning email is sent. */
export const ACCOUNT_DELETION_WARNING_DAYS_BEFORE = 2;

/**
 * "Create your first portfolio" invitation drip: day offsets from the sequence start
 * (`users.complete_account_invitation_started_at`) at which each email becomes due. Its length is
 * the maximum number of invitation emails a user ever gets.
 */
export const COMPLETE_ACCOUNT_INVITATION_STEP_DAYS = [1, 7, 14] as const;
/** Minimum calendar days between two invitation emails, so a backlog never sends on consecutive days. */
export const COMPLETE_ACCOUNT_INVITATION_MIN_GAP_DAYS = 3;
