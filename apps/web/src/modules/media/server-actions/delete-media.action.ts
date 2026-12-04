"use server";

import type { ActionReturn } from "@repo/common-lib/types/response";
import { revalidateTag } from "next/cache";
import { errorName, webLogger, withLogTrace } from "@/lib/logging/logger";
import {
  getFriendlyApiErrors,
  requireSession,
  unauthorizedActionReturn,
} from "@/modules/auth/helpers";
import mediaService from "../media.service";

export const deleteMediaAction = async (
  id: number,
): Promise<ActionReturn<boolean>> =>
  withLogTrace(
    async () => {
      let userId: number | undefined;
      let step = "session";
      try {
        // Real ownership of `id` is validated against the media row on the backend
        // (mediaService.delete); this only needs to confirm the caller is signed in.
        const session = await requireSession();
        if (!session) {
          return await unauthorizedActionReturn<boolean>();
        }
        userId = session.id;
        const fields = {
          user_id: userId,
          media_id: id,
          count: 1,
          mode: "single",
          operation: "media-delete",
        };
        webLogger.info("Media deletion started", fields);

        step = "api-delete";
        const response = await mediaService.delete(id);
        if (response.error) {
          const failure = {
            ...fields,
            step: "api-result",
            status_code: response.error.status_code,
          };
          if (
            response.error.status_code >= 400 &&
            response.error.status_code < 500
          ) {
            webLogger.warn("Media deletion API rejected", failure);
          } else {
            webLogger.error("Media deletion API failed", failure);
          }
          return {
            data: null,
            errors: await getFriendlyApiErrors(response),
          };
        }

        webLogger.info("Media deletion API completed", {
          ...fields,
          step: "api-result",
        });

        step = "cache-revalidation";
        revalidateTag(`user-${session.id}`, "max");
        webLogger.info("Media cache revalidated", { ...fields, step });

        webLogger.success("Media deletion completed", fields);
        return {
          data: true,
          errors: null,
        };
      } catch (error) {
        webLogger.error("Media deletion failed", {
          ...(userId !== undefined && { user_id: userId }),
          media_id: id,
          step,
          error_name: errorName(error),
          operation: "media-delete",
        });
        throw error;
      }
    },
    { kind: "action" },
  );
