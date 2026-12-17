import { MAX_COLLECTION_ITEMS } from "@repo/common-lib/constants/limits";
import { ENTITY_TITLE_MAX_LENGTH } from "@repo/common-lib/constants/validation";
import * as z from "zod";
import {
  requiredString,
  type Translator,
  tooLongMessage,
} from "@/lib/validation/zod-helpers";

const collectionMediaItemSchema = z.object({
  id: z.number(),
  position: z.number(),
});

export const createCollectionSchema = (t: Translator) =>
  z.object({
    title: requiredString(t, t("fields.title")).max(
      ENTITY_TITLE_MAX_LENGTH,
      tooLongMessage(t, t("fields.title")),
    ),
    description: z.string().optional(),
    user_id: z.number(),
    is_highlight: z.boolean().optional(),
    is_active: z.boolean().optional(),
    media: z
      .array(collectionMediaItemSchema)
      .min(1, t("validation.minCollectionMedia"))
      .max(
        MAX_COLLECTION_ITEMS,
        t("validation.maxCollectionMedia", { max: MAX_COLLECTION_ITEMS }),
      )
      .optional(),
  });

export type CreateCollectionSchemaType = z.infer<
  ReturnType<typeof createCollectionSchema>
>;

export const updateCollectionSchema = (t: Translator) =>
  z.object({
    title: requiredString(t, t("fields.title"))
      .max(ENTITY_TITLE_MAX_LENGTH, tooLongMessage(t, t("fields.title")))
      .optional(),
    description: z.string().optional(),
    is_highlight: z.boolean().optional(),
    is_active: z.boolean().optional(),
    media: z
      .array(collectionMediaItemSchema)
      .min(1, t("validation.minCollectionMedia"))
      .max(
        MAX_COLLECTION_ITEMS,
        t("validation.maxCollectionMedia", { max: MAX_COLLECTION_ITEMS }),
      )
      .optional(),
  });

export type UpdateCollectionSchemaType = z.infer<
  ReturnType<typeof updateCollectionSchema>
>;
