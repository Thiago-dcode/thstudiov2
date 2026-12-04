"use server";

import type { ActionReturn } from "@repo/common-lib/types/response";
import type { UserFolder } from "@repo/common-lib/types/user-folder";
import { getTranslations } from "next-intl/server";
import {
  getFailureFromApiError,
  getObjErrorFromZod,
} from "@/modules/auth/helpers";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { renameUserFolderSchema } from "../schemas/user-folder-schemas";
import userFoldersService from "../user-folders.service";

type RenameUserFolderInput = { public_id: string; name: string };

/** Renames one of the signed-in user's folders. */
export const renameUserFolderAction = async (
  input: RenameUserFolderInput,
): Promise<ActionReturn<UserFolder, RenameUserFolderInput>> => {
  const t = await getTranslations();

  const userAuth = await userSession();
  if (!userAuth) {
    return { errors: [t("actions.unauthorized")], data: null };
  }

  const validated = renameUserFolderSchema(t).safeParse({
    public_id: input.public_id,
    name: typeof input.name === "string" ? input.name.trim() : input.name,
  });
  if (!validated.success) {
    return {
      errors: [],
      inputErrors: getObjErrorFromZod(validated.error),
      data: null,
    };
  }

  const response = await userFoldersService.rename(
    userAuth.id,
    validated.data.public_id,
    { name: validated.data.name },
  );
  if (response.data) {
    return { data: response.data, errors: null, inputErrors: undefined };
  }

  return getFailureFromApiError(response);
};
