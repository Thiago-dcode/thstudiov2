import {
  FOLDER_NAME_MAX_CHARS,
  MAX_MEDIA_MOVE_BATCH,
} from "@repo/common-lib/constants/limits";
import * as z from "zod";
import {
  maxLengthMessage,
  requiredString,
  type Translator,
} from "@/lib/validation/zod-helpers";
import { updateManyMediaFieldsSchema } from "@/modules/media/schemas/media-shemas";

/** Same rule as the API: required, at most `FOLDER_NAME_MAX_CHARS` once trimmed. */
const folderName = (t: Translator) =>
  requiredString(t, t("fields.name")).max(
    FOLDER_NAME_MAX_CHARS,
    maxLengthMessage(t, t("fields.name"), FOLDER_NAME_MAX_CHARS),
  );

export const createUserFolderSchema = (t: Translator) =>
  z.object({
    name: folderName(t),
    parent_public_id: z.uuid().optional(),
  });

export const renameUserFolderSchema = (t: Translator) =>
  z.object({
    public_id: z.uuid(),
    name: folderName(t),
  });

/** No field here is typed by the user, so it needs no translated messages. */
export const deleteUserFolderSchema = (_t: Translator) =>
  z.object({
    public_id: z.uuid(),
    delete_items: z.boolean(),
  });

/** A folder media edit: the folder, whether its subfolders count, and the shared batch changes. */
export const updateFolderMediaSchema = (t: Translator) =>
  z.object({
    folder_public_id: z.uuid(),
    include_children: z.boolean(),
    update: updateManyMediaFieldsSchema(t),
  });

export const moveMediaToFolderSchema = (t: Translator) =>
  z.object({
    folder_public_id: z.uuid(),
    media_ids: z
      .array(z.number().int().positive())
      .min(1)
      .max(
        MAX_MEDIA_MOVE_BATCH,
        t("atelier.library.move.tooMany", { max: MAX_MEDIA_MOVE_BATCH }),
      ),
  });
