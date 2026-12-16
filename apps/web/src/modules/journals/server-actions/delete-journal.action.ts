"use server";

import type { ActionReturn } from "@repo/common-lib/types/response";
import { refresh } from "next/cache";
import { getTranslations } from "next-intl/server";
import { errorName, webLogger, withLogTrace } from "@/lib/logging/logger";
import {
  getFriendlyApiErrors,
  requireSession,
  unauthorizedActionReturn,
} from "@/modules/auth/helpers";
import journalService from "../journal.service";

export const deleteJournalAction = async (
  id: number,
): Promise<ActionReturn<boolean>> =>
  withLogTrace(
    async () => {
      const session = await requireSession();
      if (!session) {
        return await unauthorizedActionReturn<boolean>();
      }

      const operation = "journal-delete";
      if (!Number.isInteger(id) || id < 1) {
        const t = await getTranslations();
        webLogger.warn("Journal delete invalid payload", {
          journal_id: id,
          reason: "id",
          operation,
        });
        return {
          data: null,
          errors: [t("actions.genericError")],
        };
      }

      let step: "api" | "refresh" = "api";
      try {
        const response = await journalService.delete(id);

        if (response.error) {
          webLogger.warn("Journal delete rejected", {
            journal_id: id,
            api_error_code: response.error.api_error_code ?? null,
            status_code: response.error.status_code,
            operation,
          });
          return {
            data: null,
            errors: await getFriendlyApiErrors(response),
          };
        }

        step = "refresh";
        refresh();

        webLogger.success("Journal deleted", {
          journal_id: id,
          operation,
        });

        return {
          data: true,
          errors: null,
        };
      } catch (error) {
        webLogger.error("Journal delete failed", {
          step,
          journal_id: id,
          error_name: errorName(error),
          operation,
        });
        throw error;
      }
    },
    { kind: "action" },
  );
