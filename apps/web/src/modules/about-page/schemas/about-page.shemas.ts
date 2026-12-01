import { ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import { htmlToText } from "@repo/common-lib/utils/rich-text";
import * as z from "zod";
import type { Translator } from "@/lib/validation/zod-helpers";

// The 20–1000 bound caps the visible story, so it is measured on the flattened text, not on the
// raw HTML (markup would otherwise count against it). The value is still sent as HTML untouched.
const aboutTextLength = (value: string) =>
  htmlToText(value, ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS).length;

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
      .refine((v) => aboutTextLength(v) <= 1000, {
        message: t("validation.aboutPage.descriptionMax"),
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
      .refine((v) => aboutTextLength(v) <= 1000, {
        message: t("validation.aboutPage.descriptionMax"),
      })
      .optional(),
  });
