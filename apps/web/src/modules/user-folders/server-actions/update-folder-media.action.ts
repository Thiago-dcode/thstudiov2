"use server";

import type { UpdateManyMediaFields } from "@repo/common-lib/types/media";
import type { ActionReturn } from "@repo/common-lib/types/response";
import type { UpdateFolderMediaResult } from "@repo/common-lib/types/user-folder";
import { trimValues } from "@repo/common-lib/utils/cleanObj";
import { getTranslations } from "next-intl/server";
import { errorName, webLogger, withLogTrace } from "@/lib/logging/logger";
import {
  getFailureFromApiError,
  getObjErrorFromZod,
} from "@/modules/auth/helpers";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { updateFolderMediaSchema } from "../schemas/user-folder-schemas";
import userFoldersService from "../user-folders.service";

export type UpdateFolderMediaActionInput = {
  folder_public_id: string;
  include_children: boolean;
  update: UpdateManyMediaFields;
};

/**
 * Queues the same changes for every live media in one of the signed-in user's folders, or in its
 * whole tree. The API job picks the media and skips busy and blocked ones; the outcome arrives as a
 * `BATCH_MEDIA_UPDATE` notification.
 */
export const updateFolderMediaAction = async (
  input: UpdateFolderMediaActionInput,
): Promise<
  ActionReturn<UpdateFolderMediaResult, UpdateFolderMediaActionInput>
> =>
  withLogTrace(
    async () => {
      let userId: number | undefined;
      let folderPublicId: string | undefined;
      let step = "session";
      try {
        const t = await getTranslations();

        const userAuth = await userSession();
        if (!userAuth) {
          return { errors: [t("actions.unauthorized")], data: null };
        }
        userId = userAuth.id;

        step = "validation";
        const { update } = input;
        // `trimValues` mutates in place, and `update` and its `location` are objects the caller
        // still holds.
        const validated = updateFolderMediaSchema(t).safeParse({
          folder_public_id: input.folder_public_id,
          include_children: input.include_children,
          update: trimValues(
            {
              ...update,
              ...(update?.location && { location: { ...update.location } }),
              ...(Array.isArray(update?.category_ids) && {
                category_ids: [...new Set(update.category_ids)],
              }),
            },
            { deep: true },
          ),
        });
        if (!validated.success) {
          return {
            // The dialog only offers valid changes, so this needs a general message too.
            errors: [t("actions.genericError")],
            inputErrors: getObjErrorFromZod(validated.error),
            data: null,
          };
        }
        const { folder_public_id, include_children } = validated.data;
        folderPublicId = folder_public_id;
        const logContext = {
          user_id: userId,
          folder_public_id,
          include_children,
          // Key names only: never the title or place itself.
          fields: Object.keys(validated.data.update).join(","),
          operation: "update-folder-media",
        };
        webLogger.info("Folder media edit started", logContext);

        step = "api-update";
        const response = await userFoldersService.updateMedia(
          userAuth.id,
          folder_public_id,
          { include_children, update: validated.data.update },
        );
        if (response.data) {
          // Nothing has changed yet (the API job does the writes), so there is no tag to revalidate.
          webLogger.success("Folder media edit queued", logContext);
          return { data: response.data, errors: null, inputErrors: undefined };
        }

        const { status_code } = response.error;
        const failure = { ...logContext, step: "api-result", status_code };
        if (status_code >= 400 && status_code < 500) {
          webLogger.warn("Folder media edit request failed", failure);
        } else {
          webLogger.error("Folder media edit request failed", failure);
        }

        return getFailureFromApiError(response);
      } catch (error) {
        webLogger.error("Folder media edit request failed", {
          ...(userId !== undefined && { user_id: userId }),
          ...(folderPublicId && { folder_public_id: folderPublicId }),
          step,
          error_name: errorName(error),
          operation: "update-folder-media",
        });
        throw error;
      }
    },
    { kind: "action" },
  );
