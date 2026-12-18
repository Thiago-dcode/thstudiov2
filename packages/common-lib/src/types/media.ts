import {
  MediaSchema,
  MediaTranslationSchema,
} from "../schemas/media";
import { OffsetPaginationRequest } from "./request";
import { EnumType } from "../constants/enums";
import { MEDIA_ORDER_BY_COLUMNS } from "../constants/media";
import type { SqlOrderDirection } from "./database";
import type { LocationInput, LocationSummary } from "./location";
import type { CategoryBase } from "./category";
import type {
  JOB_DELETE_REPLACED_MEDIA_OBJECT,
  JOB_REGENERATE_MEDIA_THUMBNAIL,
  JOB_SET_VIDEO_THUMBNAIL,
} from "../constants/queues";

// ==================== MEDIA TYPES ====================

/** The place a media was made, as media responses carry it (a slice of the `locations` row). */
export type MediaLocation = Pick<LocationSummary, 'id' | 'formatted' | 'name'>;

/**
 * Columns that never leave the server: deletion bookkeeping, the soft-delete stamp, the upload
 * dedup fingerprint and the video cover sequence (`cover_requested_seq` is bumped by the api on each
 * cover pick, `cover_applied_seq` stamped by the worker when that pick is committed). Not part of
 * any response or client input, and not in `MediaRepository.COLUMNS`, so no generic read or
 * `updateById` touches them.
 */
type ServerOnlyMediaFields =
  | 'requested_to_delete_at'
  | 'delete_tries'
  | 'delete_last_attempt_at'
  | 'deleted_at'
  | 'content_hash'
  | 'cover_requested_seq'
  | 'cover_applied_seq';

// Media with timestamps
export type Media = Omit<MediaSchema, ServerOnlyMediaFields | 'user_id'> & {
  /** Nullable in storage, but media is only ever read and edited through its owner. */
  user_id: number;
  /** Present when the row was read with its location joined; null when none is set. */
  location?: MediaLocation | null;
  /**
   * The disciplines / art styles on this media (never its AI tags), in the request language.
   * Only on the owner's atelier list, where the editor needs them.
   */
  categories?: CategoryBase[];
  /** How many of the owner's collections hold this media. Only on the owner's atelier list. */
  collections_count?: number;
  /**
   * How many distinct portfolios show this media — placed directly or through one of the
   * portfolio's collections, since both render it. Only on the owner's atelier list.
   */
  portfolios_count?: number;
};
// Media translation without id

export type MediaPortfolio = Pick<Media, 'id' | 'public_id' | 'title' | 'thumbnail' | 'video_preview' | 'url' | 'seo_alt' | 'seo_description' | 'seo_filename' | 'seo_title' | 'shape' | 'aspect_ratio' | 'is_highlight' | 'media_type'> & {
  position: number
  /**
   * Only on the owner's editor read, which also loads switched-off media. Public reads never
   * load inactive media, so they leave it out.
   */
  is_active?: boolean;
};
export type MediaTranslation = MediaTranslationSchema;

export type MediaUser = {
  id: number;
  username: string;
  name?: string | null;
  surname?: string | null;
};

export type MediaWithUser = Media & {
  user: MediaUser;
  /** LLM-assigned content tags, localized to the request language (media detail fetch only). */
  tags?: string[];
};

export type FullMedia = Media & {
  translations: MediaTranslation[]
}
export type MediaIndexRequest = OffsetPaginationRequest & {
  search?: string;
  user_id?: number;
  /**
   * Only these media. Only the owner route (`GET /users/:id/media`) accepts it from a client;
   * always combined with `user_id`, never widens it.
   */
  ids?: number[];
  /** Internal: set by `GET /users/:id/folders/:public_id/media`, never read from a client query. */
  folder_id?: number | number[];
  /** Internal: with `folder_id`, also lists media filed nowhere (the root shows them). */
  with_unfiled?: boolean;
  shape?: EnumType<'MEDIA_SHAPE'>;
  media_type?: EnumType<'MEDIA_TYPE'>;
  is_active?: boolean;
  blocked?: boolean;
  is_featured?: boolean;
  completed?: boolean;
  /**
   * Whether the row's processing failed (`status = 'FAILED'`). Paired with `completed: false` it
   * separates a first upload still in flight from one that died.
   */
  failed?: boolean;
  is_value_pillars?: boolean;
  is_highlight?: boolean;
  /** When false, join users and return `MediaWithUser[]`. Defaults to true (`Media[]`). */
  compact?: boolean;
  order_by?: MediaOrderBy;
  order?: SqlOrderDirection;
  /**
   * Internal: adds `collections_count` / `portfolios_count`. Set by the owner-only route, never
   * accepted from a client (the request DTO doesn't declare it, so the whitelist pipe drops it).
   */
  with_usage_counts?: boolean;
  /** Internal, owner-only like `with_usage_counts`: adds `categories` to each row. */
  with_categories?: boolean;
}

export type MediaOrderBy = (typeof MEDIA_ORDER_BY_COLUMNS)[number];

/** Query params for listing a user's media (GET /users/:id/media; `user_id` is the path param). */
export type GetAllUserMediaQueryParams = Omit<MediaIndexRequest, 'user_id' | 'folder_id'>;

// Fields generated internally by the system (user cannot set these)
type InternalMediaFields = 'id' | 'public_id' | 'bytes' | 'url' | 'thumbnail' | 'thumbnail_bytes' | 'previews' | 'previews_bytes' | 'video_preview' | 'video_preview_bytes' | 'duration_seconds' | 'shape' | 'aspect_ratio' | 'extension' | 'media_type' | 'blocked_at' | 'is_active' | 'is_featured' | 'is_value_pillars' | 'is_highlight' | 'status' | 'completed_at' | 'failed_reason' | 'seo_filename' | 'seo_generated_at' | 'location_id' | ServerOnlyMediaFields | 'created_at' | 'updated_at';

/**
 * Users never send `location_id`: they send the place they picked, which the API resolves into
 * a `locations` row. `null` on update clears it.
 */
type MediaLocationPayload = { location?: LocationInput | null };

/**
 * The disciplines / art styles the artist picked, as ids. On update an empty array clears them and
 * absent leaves them alone. When a media has none, the AI metadata job picks them itself.
 */
type MediaCategoriesPayload = { category_ids?: number[] };

// What users can provide when creating media (public API input)
export type PublicCreateMediaInput = Partial<Omit<MediaSchema, InternalMediaFields | 'user_id'>> &
  Pick<Media, 'user_id'> &
  MediaLocationPayload;
export type CreateMediaInputWithFile = PublicCreateMediaInput & {
  generate_metadata?: boolean;
  /** The user's folder to file the upload in, by public UUID; the root when absent. */
  folder_public_id?: string;
  /**
   * SHA-256 hex of the file's bytes, computed in the browser before upload. The API refuses the
   * upload when the owner already holds a live media with the same fingerprint.
   */
  content_hash?: string;
  /** Replace the owner's existing copy when this file is a duplicate, instead of refusing it. */
  replace_if_duplicated?: boolean;
  /**
   * Client-only: the picked categories as objects, so chips can render their names. `createMediaApi`
   * (and `updateMediaApi`'s caller) turn them into the wire's `category_ids`; this key never leaves
   * the browser. Absent = nothing picked (create) / unchanged (edit); `[]` on an edit clears.
   */
  categories?: CategoryBase[];
  file?: File;
  /**
   * Set by `createMediaApi` once the file has been presigned and PUT directly to S3 — the
   * dialog itself never populates these. `upload_id` is the uuid `createUploadUrl` returned;
   * the API rebuilds the full temp key from it plus the authenticated user, so the browser
   * never has to (or gets to) express a storage path itself.
   */
  upload_id?: string;
  original_name?: string;
  content_type?: string;
};

/** Input to `POST /media/upload-url` — what is being uploaded, before any bytes move. */
export type CreateMediaUploadUrlInput = {
  user_id: number;
  filename: string;
  content_type: string;
  size: number;
  /** SHA-256 hex of the file; checked before a presigned URL is issued. */
  content_hash?: string;
  /** Issue the URL even when the owner already holds this file: the create call replaces it. */
  replace_if_duplicated?: boolean;
};

/** Body of `POST /media/duplicates`: the SHA-256 fingerprints to check, in the order to answer them. */
export type CheckMediaDuplicatesInput = {
  content_hashes: string[];
};

/** One answer of `POST /media/duplicates`: the fingerprint and whether the caller already holds it live. */
export type MediaDuplicateCheck = [content_hash: string, duplicated: boolean];

/** Response from `POST /media/upload-url`. Only `upload_id` — never a path — travels back. */
export type CreateMediaUploadUrl = {
  upload_url: string;
  upload_id: string;
  expires_in: number;
};

// What the internal service uses to create media (includes system-generated fields).
// The generated schema types every column as required (T | null); a new row only has to say
// these, the rest default (to NULL or a column default) and stay optional.
type CreateMediaRequiredFields =
  | 'public_id'
  | 'bytes'
  | 'thumbnail_bytes'
  | 'seo_filename'
  | 'aspect_ratio'
  | 'is_featured'
  | 'is_value_pillars'
  | 'is_highlight'
  | 'is_active';

export type CreateMediaInput = Pick<MediaSchema, CreateMediaRequiredFields> &
  Partial<Omit<MediaSchema, CreateMediaRequiredFields | 'id' | 'user_id' | 'created_at' | 'updated_at'>> & {
    user_id: number;
  };

// What users can update
/**
 * `is_active` is the owner's own visibility switch; `blocked_at` stays with moderation.
 * `thumbnail_time_seconds` is not here: a new cover means a new frame extracted and moderated, so
 * it has its own route (`PATCH /media/:id/thumbnail-time`) and job.
 */
export type UpdateMediaInput = Partial<Omit<MediaSchema, InternalMediaFields | 'thumbnail_time_seconds' | 'user_id'>> &
  Partial<Pick<MediaSchema, 'is_active'>> &
  { user_id?: number } &
  MediaLocationPayload &
  MediaCategoriesPayload;

/**
 * The fields a batch edit can change. An absent key leaves the field as it is; `title: ""`,
 * `category_ids: []` and `location: null` remove it. A categories list replaces every category each
 * media had (AI tags included, as a single edit does).
 */
export type UpdateManyMediaFields = {
  title?: string;
  category_ids?: number[];
  location?: LocationInput | null;
  is_active?: boolean;
};

/** Body of `PATCH /media/batch`: the same changes applied to many media. */
export type UpdateManyMediaInput = {
  media: number[];
  update: UpdateManyMediaFields;
};

/** Body of `POST /media/delete-many`: the media the artist picked. */
export type DeleteManyMediaInput = {
  media: number[];
};

/** One media the batch delete did not remove, and why. */
export type DeleteManyMediaError = {
  media_id: number;
  message: string;
};

/** `POST /media/delete-many` — the ids that were deleted, and the ones that were not. */
export type DeleteManyMediaResult = {
  deleted: number[];
  errors: DeleteManyMediaError[];
};

// What the internal service can update (public fields + system-only SEO filename/timestamp + storage keys).
// Column-shaped: the picked place has already been resolved to `location_id`.
export type UpdateMediaInternalInput = Partial<Omit<MediaSchema, InternalMediaFields | 'user_id'>> &
  { user_id?: number } &
  Partial<Pick<
    MediaSchema,
    | 'location_id'
    | 'is_active'
    | 'seo_filename'
    | 'seo_generated_at'
    | 'url'
    | 'thumbnail'
    | 'previews'
    | 'previews_bytes'
    | 'video_preview'
    | 'video_preview_bytes'
    | 'duration_seconds'
    | 'status'
    | 'completed_at'
    | 'failed_reason'
    | 'bytes'
    | 'thumbnail_bytes'
    | 'shape'
    | 'aspect_ratio'
    | 'extension'
  >>;

// ==================== MEDIA TRANSLATION TYPES ====================


// CreateMediaTranslationInput - required fields for creating translation
export type CreateMediaTranslationInput = Omit<MediaTranslationSchema, 'id'>;

export type UpdateMediaTranslationInput = Partial<Omit<MediaTranslationSchema, 'id' | 'media_id'>>;

/** Payload for the async media update worker (`JOB_UPDATE_MEDIA`). */
export type UpdateMediaJobInput = {
  media_id: number;
  user_id: number;
  data: UpdateMediaInput;
};

export type MediaSeoFields = Pick<Media, 'seo_title' | 'seo_description' | 'seo_alt' | 'seo_filename'>


/** Where `process-media` reads the original and writes the media. */
export type MediaJobSource = {
  /** Private-bucket key: `originals/{userPublicId}/{mediaPublicId}/{uploadId}`. */
  original_key: string;
  /** Public-bucket key of the processed media: `users/{u}/media/{m}/{filename}.{ext}`. */
  media_path: string;
};

export type MediaJobDto = {
  media: Media,
  generate_metadata?: boolean,
  source: MediaJobSource,
}


/**
 * How a read treats the owner's `is_active` switch. Public reads leave inactive media out; only the
 * owner's editor asks for them, so saving a portfolio/collection can't drop media it never loaded.
 */
export type MediaVisibility = { includeInactive?: boolean };

export type RegenerateMediaThumbnailJobInput = {
  media_id: number;
};

/** Body of `PATCH /media/:id/thumbnail-time`: the second of the video to use as its cover. */
export type UpdateMediaThumbnailTimeInput = {
  thumbnail_time_seconds: number;
};

/** Payload for `JOB_SET_VIDEO_THUMBNAIL`: re-extract a finished video's cover at a new second. */
export type SetVideoThumbnailJobInput = UpdateMediaThumbnailTimeInput & {
  media_id: number;
  /**
   * The `cover_requested_seq` the api's claim returned for this pick. The worker commits the cover
   * only while it is still the requested one, so the artist's last pick wins. Required for
   * producers; the worker still tolerates its absence for jobs queued before this field existed.
   */
  seq: number;
};

/** Payload for `JOB_DELETE_REPLACED_MEDIA_OBJECT`: a storage key a media stopped pointing at. */
export type DeleteReplacedMediaObjectJobInput = {
  media_id: number;
  path: string;
};

/** Job name → payload of every job on `MEDIA_THUMBNAIL_QUEUE`, for the message-service queue handle. */
export type MediaThumbnailJobs = {
  [JOB_REGENERATE_MEDIA_THUMBNAIL]: RegenerateMediaThumbnailJobInput;
  [JOB_SET_VIDEO_THUMBNAIL]: SetVideoThumbnailJobInput;
  [JOB_DELETE_REPLACED_MEDIA_OBJECT]: DeleteReplacedMediaObjectJobInput;
};

/** Payload for `JOB_INVALIDATE_MEDIA_SEO_CACHE`: drop a media's cached SEO metadata (all locales). */
export type InvalidateMediaSeoCacheJobInput = {
  public_id: string;
};

