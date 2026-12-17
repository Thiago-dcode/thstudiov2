import {
  CONTACT_MESSAGE_MAX_LENGTH,
  CONTACT_NAME_MAX_LENGTH,
  CONTACT_SUBJECT_MAX_LENGTH,
} from "@repo/common-lib/constants/validation";
import * as z from "zod";
import {
  emailField,
  requiredString,
  type Translator,
  tooLongMessage,
} from "@/lib/validation/zod-helpers";

export const createUserContactSchema = (t: Translator) =>
  z.object({
    name: requiredString(t, t("fields.name")).max(
      CONTACT_NAME_MAX_LENGTH,
      tooLongMessage(t, t("fields.name")),
    ),
    email: emailField(t),
    subject: requiredString(t, t("fields.subject")).max(
      CONTACT_SUBJECT_MAX_LENGTH,
      tooLongMessage(t, t("fields.subject")),
    ),
    message: requiredString(t, t("fields.message")).max(
      CONTACT_MESSAGE_MAX_LENGTH,
      tooLongMessage(t, t("fields.message")),
    ),
    user_id: z.coerce
      .number()
      .min(1, t("validation.required", { field: t("fields.artistId") })),
  });

export type CreateUserContactSchemaType = z.infer<
  ReturnType<typeof createUserContactSchema>
>;
