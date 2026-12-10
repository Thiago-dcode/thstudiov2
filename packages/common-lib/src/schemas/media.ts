import { TABLES_ENUM, EnumType } from "../constants/enums";
import { TableColumn } from "../types/database";
import type { LocationSchema } from "./location";

// Table schemas (`MediaSchema`, `MediaTranslationSchema`, `tables*`, `*SchemaColumns`) are generated
// from the migrated DB and packages/database/gen.config.ts: `pnpm --filter @repo/database gen:all`.
// Only what the generator can't know lives below: the `previews` jsonb shape and the joined row types.
import { tablesMedia, type MediaSchema as GeneratedMediaSchema } from "./generated/media";
export * from "./generated/media";

// ==================== MEDIA SCHEMA ====================
/**
 * `previews` is a `jsonb` column, which the generator can only type as `unknown`.
 * VIDEO only: ordered storage keys of the video's stills. `previews[0]` is the cover — the frame at
 * `thumbnail_time_seconds`, or the default inset frame when none was picked — and the rest are
 * moderation samples spread across the clip. `thumbnail` points at `previews[0]` — the same object,
 * not a copy — so every consumer that already reads a thumbnail keeps reading a real static WebP.
 *
 * Other columns worth knowing (see the migrations for the full story):
 * - `video_preview`: the short playable clip. Equals `url` when the source was already short enough
 *   to be its own preview, so callers must not assume it is a distinct object.
 * - `thumbnail_time_seconds`: the second the artist picked as the cover, as the worker clamped it
 *   into the clip; null when none was picked.
 * - `seo_generated_at`, `requested_to_delete_at`, `delete_tries`, `delete_last_attempt_at`: internal,
 *   never part of a public response or client input.
 */
export type MediaSchema = Omit<GeneratedMediaSchema, 'previews'> & {
  previews: string[] | null;
};

export type MediaSchemaWithoutTimestamps = Omit<MediaSchema, 'created_at' | 'updated_at'>;

// Repositories select the timestamps too, so the column union is built from the full row (the
// generated one omits them).
export type MediaSchemaColumns = TableColumn<typeof tablesMedia, MediaSchema>;

export type MediaWithUserSchema = MediaSchema & {
  u_id: number;              // COLLISION: id
  username: string;
  name?: string | null;
  surname?: string | null;
}

const tablesMediaWithUser = [TABLES_ENUM.MEDIA, TABLES_ENUM.USERS] as const;
export type MediaWithUserSchemaColumns = TableColumn<typeof tablesMediaWithUser, MediaWithUserSchema>;

// ==================== MEDIA LOCATION JOIN ====================
/** The `locations` columns a media read LEFT JOINs, aliased `l_*` so `id`/`name` never collide. */
export type MediaLocationJoinSchema = {
  l_id: number | null;         // COLLISION: id
  l_formatted: string | null;
  l_name: string | null;       // COLLISION: users.name
};

const tablesMediaLocation = [TABLES_ENUM.LOCATIONS] as const;
export type MediaLocationJoinColumns = TableColumn<
  typeof tablesMediaLocation,
  Pick<LocationSchema, 'id' | 'formatted' | 'name'> & MediaLocationJoinSchema
>;

// ==================== MEDIA WITH TRANSLATIONS SCHEMA ====================
export type MediaWithTranslationsSchema = MediaSchema & {
  tr_id?: number;
  tr_name?: string;
  tr_description?: string;
  language_code?: EnumType<'LANGUAGE_CODE'>;
  media_id?: number;
};

const tablesMediaWithTranslations = [TABLES_ENUM.MEDIA, TABLES_ENUM.MEDIA_TRANSLATIONS] as const;
export type MediaWithTranslationsSchemaColumns = TableColumn<typeof tablesMediaWithTranslations, MediaWithTranslationsSchema>;
