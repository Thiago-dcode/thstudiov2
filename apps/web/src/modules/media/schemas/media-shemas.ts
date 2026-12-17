import { ENUMS } from "@repo/common-lib/constants/enums";
import {
  MAX_CATEGORIES_MEDIA,
  MAX_MEDIA_DELETE_BATCH,
  MAX_MEDIA_UPDATE_BATCH,
  MAX_MEDIA_UPLOAD_FILES,
  MAX_VIDEO_DURATION_SECONDS,
} from "@repo/common-lib/constants/limits";
import { MEDIA_DESCRIPTION_MAX_LENGTH } from "@repo/common-lib/constants/validation";
import * as z from "zod";
import {
  formDataBoolean,
  type Translator,
  tooLongMessage,
} from "@/lib/validation/zod-helpers";
import { locationInputSchema } from "@/modules/locations/schemas/location-input.schema";

/** Mirrors the `media.title` VARCHAR(255) column; inputs use it as `maxLength` too. */
export const MEDIA_TITLE_MAX = 255;
export const MEDIA_SEO_MAX = 255;
const SEO_MAX = MEDIA_SEO_MAX;

/** Ids of the disciplines / art styles the artist picked. Empty on an update clears them. */
const categoryIdsSchema = z
  .array(z.number().int().positive())
  .max(MAX_CATEGORIES_MEDIA)
  .optional();

const mediaTitleSchema = (t: Translator) =>
  z.string().max(MEDIA_TITLE_MAX, tooLongMessage(t, t("fields.title")));

/** The media a batch request acts on. */
const mediaIdsSchema = (max: number) =>
  z.array(z.number().int().positive()).min(1).max(max);

/**
 * A video's cover, as the second the artist picked. Rounded to the millisecond the API accepts;
 * the worker clamps it into the clip's own length, which only it knows for certain.
 */
const thumbnailTimeSecondsSchema = z
  .number()
  .min(0)
  .max(MAX_VIDEO_DURATION_SECONDS)
  .transform((seconds) => Math.round(seconds * 1000) / 1000);

export const createMediaSchema = (t: Translator) =>
  z.object({
    title: mediaTitleSchema(t).nullable().optional(),
    description: z
      .string()
      .max(
        MEDIA_DESCRIPTION_MAX_LENGTH,
        tooLongMessage(t, t("fields.description")),
      )
      .nullable()
      .optional(),
    location: locationInputSchema.nullable().optional(),
    category_ids: categoryIdsSchema,
    compression_level: z
      .enum([...ENUMS.COMPRESSION_LEVEL] as [string, ...string[]], {
        message: t("validation.invalid", { field: t("fields.file") }),
      })
      .nullable()
      .optional(),
    seo_alt: z
      .string()
      .max(SEO_MAX, tooLongMessage(t, t("fields.seoAlt")))
      .nullable()
      .optional(),
    seo_title: z
      .string()
      .max(SEO_MAX, tooLongMessage(t, t("fields.seoTitle")))
      .nullable()
      .optional(),
    seo_description: z
      .string()
      .max(SEO_MAX, tooLongMessage(t, t("fields.seoDescription")))
      .nullable()
      .optional(),
    // Must be declared, not just forwarded: zod strips unknown keys, so an undeclared field is
    // silently dropped before the request is ever built.
    generate_metadata: formDataBoolean(),
    // Lowercase SHA-256 hex, as `fingerprintFile` (@repo/ui) produces and the API validates.
    content_hash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    // Declared for the same reason: a duplicate's replace checkbox must reach the API.
    replace_if_duplicated: z.boolean().optional(),
    folder_public_id: z.uuid().nullable().optional(),
    thumbnail_time_seconds: thumbnailTimeSecondsSchema.nullable().optional(),
    user_id: z.number().int().positive(),
  });

export const updateMediaThumbnailTimeSchema = () =>
  z.object({ thumbnail_time_seconds: thumbnailTimeSecondsSchema });

export const updateMediaSchema = (t: Translator) =>
  z
    .object({
      title: mediaTitleSchema(t).nullable().optional(),
      description: z.string().nullable().optional(),
      // `null` clears the place; absent leaves it as it is.
      location: locationInputSchema.nullable().optional(),
      // `[]` clears the categories; absent leaves them as they are.
      category_ids: categoryIdsSchema,
      seo_alt: z
        .string()
        .max(SEO_MAX, tooLongMessage(t, t("fields.seoAlt")))
        .nullable()
        .optional(),
      seo_title: z
        .string()
        .max(SEO_MAX, tooLongMessage(t, t("fields.seoTitle")))
        .nullable()
        .optional(),
      seo_description: z
        .string()
        .max(SEO_MAX, tooLongMessage(t, t("fields.seoDescription")))
        .nullable()
        .optional(),
      // Declared so zod keeps it; `false` is the value that matters here (hide everywhere).
      is_active: z.boolean().optional(),
    })
    .partial();

/**
 * The changes of a batch edit (`PATCH /media/batch`, a folder media edit). Absent leaves a field
 * alone; `""`, `[]` and `null` remove it. At least one field must be set.
 */
export const updateManyMediaFieldsSchema = (t: Translator) =>
  z
    .object({
      title: mediaTitleSchema(t).optional(),
      category_ids: categoryIdsSchema,
      location: locationInputSchema.nullable().optional(),
      is_active: z.boolean().optional(),
    })
    .refine((update) =>
      Object.values(update).some((value) => value !== undefined),
    );

/** Body of `PATCH /media/batch`. */
export const updateManyMediaSchema = (t: Translator) =>
  z.object({
    media: mediaIdsSchema(MAX_MEDIA_UPDATE_BATCH),
    update: updateManyMediaFieldsSchema(t),
  });

/** Body of `POST /media/delete-many`. */
export const deleteManyMediaSchema = z.object({
  media: mediaIdsSchema(MAX_MEDIA_DELETE_BATCH),
});

/** Body of `POST /media/duplicates`: lowercase SHA-256 hex, one pick's worth at most. */
export const checkMediaDuplicatesSchema = z.object({
  content_hashes: z
    .array(z.string().regex(/^[a-f0-9]{64}$/))
    .min(1)
    .max(MAX_MEDIA_UPLOAD_FILES),
});

export type CreateMediaSchemaType = z.infer<
  ReturnType<typeof createMediaSchema>
>;
export type UpdateMediaSchemaType = z.infer<
  ReturnType<typeof updateMediaSchema>
>;
