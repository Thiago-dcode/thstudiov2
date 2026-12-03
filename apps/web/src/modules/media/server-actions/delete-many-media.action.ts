"use server";

import type {
  DeleteManyMediaInput,
  DeleteManyMediaResult,
} from "@repo/common-lib/types/media";
import type { ActionReturn } from "@repo/common-lib/types/response";
import { revalidateTag } from "next/cache";
import { getTranslations } from "next-intl/server";
import { errorName, webLogger, withLogTrace } from "@/lib/logging/logger";
import {
  getFriendlyApiErrors,
  getObjErrorFromZod,
  requireSession,
  unauthorizedActionReturn,
} from "@/modules/auth/helpers";
import mediaService from "../media.service";
import { deleteManyMediaSchema } from "../schemas/media-shemas";

export const deleteManyMediaAction = async (
  mediaIds: number[],
): Promise<ActionReturn<DeleteManyMediaResult, DeleteManyMediaInput>> =>
  withLogTrace(
    async () => {
      const inputs = { media: mediaIds };
      let userId: number | undefined;
      let step = "session";
      try {
        // Ownership of each id is checked against the media row on the API. This only
        // confirms the caller is signed in.
        const session = await requireSession();
        if (!session) {
          return await unauthorizedActionReturn<
            DeleteManyMediaResult,
            DeleteManyMediaInput
          >(inputs);
        }
        userId = session.id;

        const ids = Array.isArray(mediaIds) ? [...new Set(mediaIds)] : mediaIds;
        const validated = deleteManyMediaSchema.safeParse({ media: ids });
        if (!validated.success) {
          const t = await getTranslations();
          const inputErrors = getObjErrorFromZod(validated.error);
          return {
            data: null,
            errors: inputErrors.media
              ? [inputErrors.media]
              : [t("actions.genericError")],
            inputErrors,
            inputs,
          };
        }

        const fields = {
          user_id: userId,
          count: validated.data.media.length,
          mode: "batch",
          operation: "media-delete-many",
        };
        webLogger.info("Media batch deletion started", fields);

        step = "api-delete";
        const result = await mediaService.deleteMany(validated.data);
        if (result.error) {
          const failure = {
            ...fields,
            step: "api-result",
            status_code: result.error.status_code,
          };
          if (
            result.error.status_code >= 400 &&
            result.error.status_code < 500
          ) {
            webLogger.warn("Media batch deletion API rejected", failure);
          } else {
            webLogger.error("Media batch deletion API failed", failure);
          }
          return {
            data: null,
            errors: await getFriendlyApiErrors(result),
            inputs,
          };
        }

        const outcome = {
          ...fields,
          step: "api-result",
          deleted_count: result.data.deleted.length,
          error_count: result.data.errors.length,
        };
        webLogger.info("Media batch deletion API completed", outcome);

        if (result.data.deleted.length) {
          step = "cache-revalidation";
          revalidateTag(`user-${session.id}`, "max");
          webLogger.info("Media cache revalidated", { ...fields, step });
        }

        webLogger.success("Media batch deletion completed", {
          ...fields,
          deleted_count: result.data.deleted.length,
          error_count: result.data.errors.length,
        });
        return {
          data: result.data,
          errors: null,
          inputErrors: undefined,
          inputs,
        };
      } catch (error) {
        webLogger.error("Media batch deletion failed", {
          ...(userId !== undefined && { user_id: userId }),
          count: Array.isArray(mediaIds) ? mediaIds.length : 0,
          step,
          error_name: errorName(error),
          operation: "media-delete-many",
        });
        throw error;
      }
    },
    { kind: "action" },
  );
