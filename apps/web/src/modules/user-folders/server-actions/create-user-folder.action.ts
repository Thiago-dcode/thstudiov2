"use server";

import type { ActionReturn } from "@repo/common-lib/types/response";
import type {
  CreateUserFolderBody,
  UserFolder,
} from "@repo/common-lib/types/user-folder";
import { getTranslations } from "next-intl/server";
import {
  getFailureFromApiError,
  getObjErrorFromZod,
} from "@/modules/auth/helpers";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { createUserFolderSchema } from "../schemas/user-folder-schemas";
import userFoldersService from "../user-folders.service";

/** Creates a folder in the signed-in user's library, inside `parent_public_id` or the root. */
export const createUserFolderAction = async (
  input: CreateUserFolderBody,
): Promise<ActionReturn<UserFolder, CreateUserFolderBody>> => {
  const t = await getTranslations();

  const userAuth = await userSession();
  if (!userAuth) {
    return { errors: [t("actions.unauthorized")], data: null };
  }

  const validated = createUserFolderSchema(t).safeParse({
    // A crafted call could send a non-string: let the schema reject it instead of throwing.
    name: typeof input.name === "string" ? input.name.trim() : input.name,
    parent_public_id: input.parent_public_id || undefined,
  });
  if (!validated.success) {
    return {
      errors: [],
      inputErrors: getObjErrorFromZod(validated.error),
      data: null,
    };
  }

  const response = await userFoldersService.create(userAuth.id, validated.data);
  if (response.data) {
    return { data: response.data, errors: null, inputErrors: undefined };
  }

  return getFailureFromApiError(response);
};
