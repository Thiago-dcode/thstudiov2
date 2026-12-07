import { ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import { ABOUT_PAGE_DESCRIPTION_MAX_CHARS } from "@repo/common-lib/constants/validation";
import { htmlToText, richTextStats } from "@repo/common-lib/utils/rich-text";
import * as z from "zod";
import type { Translator } from "@/lib/validation/zod-helpers";

// Both bounds measure the visible text, not the raw HTML (markup would otherwise count against it).
// The value is still sent as HTML untouched. The minimum uses the flattened text; the maximum counts
// exactly like the editor's counter and the API (`richTextStats` against the shared constant), so a
// description the counter accepts is never rejected here (this was a stale hardcoded 1000).
const aboutTextLength = (value: string) =>
  htmlToText(value, ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS).length;
const fitsAboutMax = (value: string) =>
  richTextStats(value).chars <= ABOUT_PAGE_DESCRIPTION_MAX_CHARS;

export const createAboutPageSchema = (t: Translator) =>
  z.object({
    title: z
      .string({ message: t("validation.aboutPage.titleType") })
      .min(5, { message: t("validation.aboutPage.titleMin") })
      .max(255, { message: t("validation.aboutPage.titleMax") })
      .optional(),
    description: z
      .string({ message: t("validation.aboutPage.descriptionRequired") })
      .refine((v) => aboutTextLength(v) >= 20, {
        message: t("validation.aboutPage.descriptionMin"),
      })
      .refine(fitsAboutMax, {
        message: t("validation.aboutPage.descriptionMax", {
          max: ABOUT_PAGE_DESCRIPTION_MAX_CHARS,
        }),
      }),
    user_id: z
      .number({ message: t("validation.aboutPage.userIdRequired") })
      .positive({ message: t("validation.aboutPage.userIdPositive") }),
  });

export const updateAboutPageSchema = (t: Translator) =>
  z.object({
    title: z
      .string({ message: t("validation.aboutPage.titleType") })
      .min(5, { message: t("validation.aboutPage.titleMin") })
      .max(255, { message: t("validation.aboutPage.titleMax") })
      .optional(),
    description: z
      .string({ message: t("validation.aboutPage.descriptionType") })
      .refine((v) => aboutTextLength(v) >= 20, {
        message: t("validation.aboutPage.descriptionMin"),
      })
      .refine(fitsAboutMax, {
        message: t("validation.aboutPage.descriptionMax", {
          max: ABOUT_PAGE_DESCRIPTION_MAX_CHARS,
        }),
      })
      .optional(),
  });
