"use server";

import {
  ALLOWED_IMAGE_FILE_TYPES,
  MAX_IMAGE_UPLOAD_BYTES,
  MAX_IMAGE_UPLOAD_MB,
} from "@repo/common-lib/constants/limits";
import type { MimeTypes } from "@repo/common-lib/types/general";
import type { FullJournal } from "@repo/common-lib/types/journal";
import type { ActionReturn } from "@repo/common-lib/types/response";
import { refresh } from "next/cache";
import { getTranslations } from "next-intl/server";
import { errorName, webLogger, withLogTrace } from "@/lib/logging/logger";
import {
  getFailureFromApiError,
  getObjErrorFromZod,
  requireSession,
  unauthorizedActionReturn,
} from "@/modules/auth/helpers";
import journalService from "../journal.service";
import {
  createJournalSchema,
  updateJournalSchema,
} from "../schemas/journal-schemas";

export type JournalActionErrorFields = {
  title?: string;
  content?: string;
  cover_image?: string;
  seo_title?: string;
  seo_description?: string;
  category_ids?: string;
  is_active?: string;
  is_internal?: string;
};

function parseOptionalBoolean(
  value: FormDataEntryValue | null,
): boolean | undefined {
  if (value === null) return undefined;
  if (value === "true" || value === "1") return true;
  if (value === "false" || value === "0") return false;
  return undefined;
}

function parseJsonField(value: FormDataEntryValue | null): unknown {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

export const createOrUpdateJournalAction = async (
  formData: FormData,
  currentJournalId?: number,
): Promise<ActionReturn<FullJournal, JournalActionErrorFields>> =>
  withLogTrace(
    async () => {
      const session = await requireSession();
      if (!session) {
        return await unauthorizedActionReturn<
          FullJournal,
          JournalActionErrorFields
        >();
      }

      const isUpdate =
        typeof currentJournalId === "number" &&
        Number.isInteger(currentJournalId) &&
        currentJournalId > 0;
      const operation = isUpdate ? "journal-update" : "journal-create";
      const logBase = isUpdate
        ? { operation, journal_id: currentJournalId }
        : { operation };
      const t = await getTranslations();

      const rawCover = formData.get("cover_image");
      const coverImageFile =
        rawCover instanceof File && rawCover.size > 0 ? rawCover : undefined;

      if (coverImageFile) {
        if (coverImageFile.size > MAX_IMAGE_UPLOAD_BYTES) {
          webLogger.warn("Journal save invalid payload", {
            ...logBase,
            reason: "schema",
          });
          return {
            errors: [],
            inputErrors: {
              cover_image: t("validation.file.tooLarge", {
                field: t("atelier.journal.form.coverImageLabel"),
                mb: MAX_IMAGE_UPLOAD_MB,
              }),
            },
            data: null,
          };
        }

        if (
          !ALLOWED_IMAGE_FILE_TYPES.includes(coverImageFile.type as MimeTypes)
        ) {
          webLogger.warn("Journal save invalid payload", {
            ...logBase,
            reason: "schema",
          });
          return {
            errors: [],
            inputErrors: {
              cover_image: t("validation.file.invalidType", {
                field: t("atelier.journal.form.coverImageLabel"),
              }),
            },
            data: null,
          };
        }
      }

      const rawTitle = formData.get("title");
      const rawSeoTitle = formData.get("seo_title");
      const rawSeoDescription = formData.get("seo_description");
      const removeCoverImage =
        parseOptionalBoolean(formData.get("remove_cover_image")) ?? false;
      const parsedPayload = {
        title: typeof rawTitle === "string" ? rawTitle.trim() : undefined,
        content: parseJsonField(formData.get("content")),
        cover_image: coverImageFile,
        remove_cover_image: isUpdate ? removeCoverImage : undefined,
        seo_title:
          typeof rawSeoTitle === "string" ? rawSeoTitle.trim() : undefined,
        seo_description:
          typeof rawSeoDescription === "string"
            ? rawSeoDescription.trim()
            : undefined,
        category_ids: parseJsonField(formData.get("category_ids")),
        is_active: parseOptionalBoolean(formData.get("is_active")),
        is_internal: parseOptionalBoolean(formData.get("is_internal")),
      };
      console.log(formData.get("content"));

      const schema = isUpdate ? updateJournalSchema(t) : createJournalSchema(t);
      const validated = schema.safeParse(parsedPayload);

      if (!validated.success) {
        webLogger.warn("Journal save invalid payload", {
          ...logBase,
          reason: "schema",
        });
        return {
          errors: [],
          inputErrors: getObjErrorFromZod(validated.error),
          data: null,
        };
      }

      const data = validated.data;
      const apiFormData = new FormData();

      if (data.title !== undefined) {
        apiFormData.append("title", data.title);
      }
      if (data.content !== undefined) {
        apiFormData.append("content", JSON.stringify(data.content));
      }
      if (data.category_ids !== undefined) {
        apiFormData.append("category_ids", JSON.stringify(data.category_ids));
      }
      if (data.seo_title !== undefined) {
        apiFormData.append("seo_title", data.seo_title ?? "");
      }
      if (data.seo_description !== undefined) {
        apiFormData.append("seo_description", data.seo_description ?? "");
      }
      if (data.is_active !== undefined) {
        apiFormData.append("is_active", String(data.is_active));
      }
      if (data.is_internal !== undefined) {
        apiFormData.append("is_internal", String(data.is_internal));
      }
      if (coverImageFile) {
        apiFormData.append("cover_image", coverImageFile);
      } else if (isUpdate && removeCoverImage) {
        apiFormData.append("remove_cover_image", "true");
      }

      let step: "api" | "refresh" = "api";
      try {
        const response = isUpdate
          ? await journalService.update(currentJournalId, apiFormData)
          : await journalService.create(apiFormData);

        if (response.error) {
          webLogger.warn("Journal save rejected", {
            ...logBase,
            api_error_code: response.error.api_error_code ?? null,
            status_code: response.error.status_code,
          });
          return await getFailureFromApiError(response);
        }

        step = "refresh";
        refresh();

        webLogger.success("Journal saved", {
          operation,
          journal_id: response.data.id,
          is_active: response.data.is_active,
        });

        return {
          data: response.data,
          errors: null,
          inputErrors: undefined,
        };
      } catch (error) {
        webLogger.error("Journal save failed", {
          ...logBase,
          step,
          error_name: errorName(error),
        });
        throw error;
      }
    },
    { kind: "action" },
  );
