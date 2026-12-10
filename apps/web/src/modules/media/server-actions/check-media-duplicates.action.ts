"use server";

import type {
  CheckMediaDuplicatesInput,
  MediaDuplicateCheck,
} from "@repo/common-lib/types/media";
import type { ActionReturn } from "@repo/common-lib/types/response";
import { getTranslations } from "next-intl/server";
import {
  getFriendlyApiErrors,
  getObjErrorFromZod,
  requireSession,
  unauthorizedActionReturn,
} from "@/modules/auth/helpers";
import mediaService from "../media.service";
import { checkMediaDuplicatesSchema } from "../schemas/media-shemas";

/**
 * Which of these fingerprints the signed-in user already holds: one `[content_hash, duplicated]`
 * per input, in the same order. Read-only, so it changes nothing and logs nothing on success.
 */
export const checkMediaDuplicatesAction = async (
  content_hashes: string[],
): Promise<ActionReturn<MediaDuplicateCheck[], CheckMediaDuplicatesInput>> => {
  const inputs: CheckMediaDuplicatesInput = { content_hashes };

  const session = await requireSession();
  if (!session) {
    return await unauthorizedActionReturn<
      MediaDuplicateCheck[],
      CheckMediaDuplicatesInput
    >(inputs);
  }

  const validated = checkMediaDuplicatesSchema.safeParse(inputs);
  if (!validated.success) {
    const t = await getTranslations();
    const inputErrors = getObjErrorFromZod(validated.error);
    return {
      data: null,
      errors: inputErrors.content_hashes
        ? [inputErrors.content_hashes]
        : [t("actions.genericError")],
      inputErrors,
      inputs,
    };
  }

  // The API resolves the owner from the authenticated request, not from anything sent here.
  const result = await mediaService.checkDuplicates(validated.data);
  if (result.error) {
    return {
      data: null,
      errors: await getFriendlyApiErrors(result),
      inputs,
    };
  }

  return {
    data: result.data,
    errors: null,
    inputErrors: undefined,
    inputs,
  };
};
