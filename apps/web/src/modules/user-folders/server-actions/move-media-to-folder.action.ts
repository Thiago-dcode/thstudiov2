"use server";

import type { ActionReturn } from "@repo/common-lib/types/response";
import type { MoveMediaToFolderResult } from "@repo/common-lib/types/user-folder";
import { getTranslations } from "next-intl/server";
import {
  getFailureFromApiError,
  getObjErrorFromZod,
} from "@/modules/auth/helpers";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { moveMediaToFolderSchema } from "../schemas/user-folder-schemas";
import userFoldersService from "../user-folders.service";

type MoveMediaToFolderInput = {
  folder_public_id: string;
  media_ids: number[];
};

/** Moves some of the signed-in user's media into one of their folders. */
export const moveMediaToFolderAction = async (
  input: MoveMediaToFolderInput,
): Promise<ActionReturn<MoveMediaToFolderResult, MoveMediaToFolderInput>> => {
  const t = await getTranslations();

  const userAuth = await userSession();
  if (!userAuth) {
    return { errors: [t("actions.unauthorized")], data: null };
  }

  const validated = moveMediaToFolderSchema(t).safeParse(input);
  if (!validated.success) {
    const inputErrors = getObjErrorFromZod(validated.error);
    return {
      errors: Object.values(inputErrors),
      inputErrors,
      data: null,
    };
  }

  const response = await userFoldersService.moveMedia(
    userAuth.id,
    validated.data.folder_public_id,
    { media_ids: validated.data.media_ids },
  );
  if (response.data) {
    return { data: response.data, errors: null, inputErrors: undefined };
  }

  return getFailureFromApiError(response);
};
