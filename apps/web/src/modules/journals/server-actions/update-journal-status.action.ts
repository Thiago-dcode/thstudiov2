"use server";

import type { FullJournal } from "@repo/common-lib/types/journal";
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
import { journalStatusSchema } from "../schemas/journal-schemas";

export const updateJournalStatusAction = async (
  id: number,
  input: { is_active: boolean },
): Promise<ActionReturn<FullJournal>> =>
  withLogTrace(
    async () => {
      const session = await requireSession();
      if (!session) {
        return await unauthorizedActionReturn<FullJournal>();
      }

      const operation = "journal-status-update";
      const t = await getTranslations();

      if (!Number.isInteger(id) || id < 1) {
        webLogger.warn("Journal status update invalid payload", {
          journal_id: id,
          reason: "id",
          operation,
        });
        return {
          data: null,
          errors: [t("atelier.common.moduleCard.invalidStatus")],
        };
      }

      const validated = journalStatusSchema(t).safeParse(input);
      if (!validated.success) {
        webLogger.warn("Journal status update invalid payload", {
          journal_id: id,
          reason: "schema",
          operation,
        });
        return {
          data: null,
          errors: [...new Set(validated.error.issues.map((i) => i.message))],
        };
      }

      let step: "api" | "refresh" = "api";
      try {
        const response = await journalService.update(id, {
          is_active: validated.data.is_active,
        });

        if (response.error) {
          webLogger.warn("Journal status update rejected", {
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

        webLogger.success("Journal status update completed", {
          journal_id: id,
          is_active: response.data.is_active,
          operation,
        });

        return {
          data: response.data,
          errors: null,
        };
      } catch (error) {
        webLogger.error("Journal status update failed", {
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
