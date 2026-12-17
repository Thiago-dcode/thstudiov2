import * as z from "zod";
import {
  maxLengthMessage,
  requiredString,
  type Translator,
} from "@/lib/validation/zod-helpers";

export const JOURNAL_TITLE_MAX_CHARS = 255;
export const JOURNAL_SEO_TITLE_MAX_CHARS = 70;
export const JOURNAL_SEO_DESCRIPTION_MAX_CHARS = 160;
export const JOURNAL_MAX_CATEGORIES = 5;

const tiptapDocSchema = (t: Translator) =>
  z.object(
    {
      type: z.literal("doc"),
      content: z.array(z.record(z.string(), z.unknown())).optional(),
    },
    { message: t("atelier.journal.validation.invalidContent") },
  );

const optionalSeoField = (t: Translator, label: string, max: number) =>
  z
    .string()
    .max(max, maxLengthMessage(t, label, max))
    .nullable()
    .optional();

export const createJournalSchema = (t: Translator) =>
  z.object({
    title: requiredString(t, t("fields.title")).max(
      JOURNAL_TITLE_MAX_CHARS,
      maxLengthMessage(t, t("fields.title"), JOURNAL_TITLE_MAX_CHARS),
    ),
    content: tiptapDocSchema(t),
    cover_image: z.instanceof(File).optional(),
    seo_title: optionalSeoField(
      t,
      t("fields.seoTitle"),
      JOURNAL_SEO_TITLE_MAX_CHARS,
    ),
    seo_description: optionalSeoField(
      t,
      t("fields.seoDescription"),
      JOURNAL_SEO_DESCRIPTION_MAX_CHARS,
    ),
    category_ids: z
      .array(z.number().int().positive())
      .max(
        JOURNAL_MAX_CATEGORIES,
        t("atelier.journal.validation.maxCategories", {
          max: JOURNAL_MAX_CATEGORIES,
        }),
      )
      .optional(),
    is_active: z.boolean().optional(),
    is_official: z.boolean().optional(),
  });

export type CreateJournalSchemaType = z.infer<
  ReturnType<typeof createJournalSchema>
>;

export const updateJournalSchema = (t: Translator) =>
  z.object({
    title: requiredString(t, t("fields.title"))
      .max(
        JOURNAL_TITLE_MAX_CHARS,
        maxLengthMessage(t, t("fields.title"), JOURNAL_TITLE_MAX_CHARS),
      )
      .optional(),
    content: tiptapDocSchema(t).optional(),
    cover_image: z.instanceof(File).optional(),
    remove_cover_image: z.boolean().optional(),
    seo_title: optionalSeoField(
      t,
      t("fields.seoTitle"),
      JOURNAL_SEO_TITLE_MAX_CHARS,
    ),
    seo_description: optionalSeoField(
      t,
      t("fields.seoDescription"),
      JOURNAL_SEO_DESCRIPTION_MAX_CHARS,
    ),
    category_ids: z
      .array(z.number().int().positive())
      .max(
        JOURNAL_MAX_CATEGORIES,
        t("atelier.journal.validation.maxCategories", {
          max: JOURNAL_MAX_CATEGORIES,
        }),
      )
      .optional(),
    is_active: z.boolean().optional(),
    is_official: z.boolean().optional(),
  });

export type UpdateJournalSchemaType = z.infer<
  ReturnType<typeof updateJournalSchema>
>;

export const journalStatusSchema = (t: Translator) =>
  z.object({
    is_active: z.boolean({
      message: t("atelier.common.moduleCard.invalidStatus"),
    }),
  });
