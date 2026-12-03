"use server";

import type { ActionReturn } from "@repo/common-lib/types/response";
import type { DeleteUserFolderResult } from "@repo/common-lib/types/user-folder";
import { revalidateTag } from "next/cache";
import { getTranslations } from "next-intl/server";
import { errorName, webLogger, withLogTrace } from "@/lib/logging/logger";
import {
  getFailureFromApiError,
  getObjErrorFromZod,
} from "@/modules/auth/helpers";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { deleteUserFolderSchema } from "../schemas/user-folder-schemas";
import userFoldersService from "../user-folders.service";

type DeleteUserFolderInput = { public_id: string; delete_items: boolean };

/** Deletes one of the signed-in user's folders, with its media or moving it to the root. */
export const deleteUserFolderAction = async (
  input: DeleteUserFolderInput,
): Promise<ActionReturn<DeleteUserFolderResult, DeleteUserFolderInput>> =>
  withLogTrace(
    async () => {
      let userId: number | undefined;
      let folderPublicId: string | undefined;
      let deleteItems: boolean | undefined;
      let step = "session";
      try {
        const t = await getTranslations();

        const userAuth = await userSession();
        if (!userAuth) {
          return { errors: [t("actions.unauthorized")], data: null };
        }
        userId = userAuth.id;

        step = "validation";
        const validated = deleteUserFolderSchema(t).safeParse({
          public_id: input.public_id,
          delete_items: input.delete_items,
        });
        if (!validated.success) {
          return {
            // Neither field is one the user can see, so the form needs a general message.
            errors: [t("actions.genericError")],
            inputErrors: getObjErrorFromZod(validated.error),
            data: null,
          };
        }
        const { public_id, delete_items } = validated.data;
        folderPublicId = public_id;
        deleteItems = delete_items;
        const fields = {
          user_id: userId,
          folder_public_id: public_id,
          delete_items,
          operation: "user-folder-delete",
        };
        webLogger.info("Folder deletion started", fields);

        step = "api-delete";
        const response = await userFoldersService.delete(
          userAuth.id,
          public_id,
          {
            delete_items,
          },
        );
        if (response.data) {
          webLogger.info("Folder deletion API completed", {
            ...fields,
            step: "api-result",
            status: response.data.status,
            media_count: response.data.media_count,
            deleted_count: response.data.deleted.length,
            moved_count: response.data.moved,
            error_count: response.data.errors.length,
          });

          step = "cache-revalidation";
          revalidateTag(`user-${userAuth.id}`, "max");
          webLogger.info("Folder cache revalidated", { ...fields, step });
          webLogger.success("Folder deletion completed", {
            ...fields,
            status: response.data.status,
            media_count: response.data.media_count,
          });
          return { data: response.data, errors: null, inputErrors: undefined };
        }

        const { status_code } = response.error;
        const failure = {
          ...fields,
          step: "api-result",
          status_code,
        };
        if (status_code >= 400 && status_code < 500) {
          webLogger.warn("Folder delete request failed", failure);
        } else {
          webLogger.error("Folder delete request failed", failure);
        }

        return getFailureFromApiError(response);
      } catch (error) {
        webLogger.error("Folder delete request failed", {
          ...(userId !== undefined && { user_id: userId }),
          ...(folderPublicId && { folder_public_id: folderPublicId }),
          ...(deleteItems !== undefined && { delete_items: deleteItems }),
          step,
          error_name: errorName(error),
          operation: "user-folder-delete",
        });
        throw error;
      }
    },
    { kind: "action" },
  );
