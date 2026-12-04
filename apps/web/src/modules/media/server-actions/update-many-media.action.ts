"use server";

import type { Media, UpdateManyMediaInput } from "@repo/common-lib/types/media";
import type { ActionReturn } from "@repo/common-lib/types/response";
import { trimValues } from "@repo/common-lib/utils/cleanObj";
import { revalidateTag } from "next/cache";
import { getTranslations } from "next-intl/server";
import {
  getFriendlyApiErrors,
  getObjErrorFromZod,
  requireSession,
  unauthorizedActionReturn,
} from "@/modules/auth/helpers";
import mediaService from "../media.service";
import { updateManyMediaSchema } from "../schemas/media-shemas";

export const updateManyMediaAction = async (
  input: UpdateManyMediaInput,
): Promise<ActionReturn<Media[], UpdateManyMediaInput>> => {
  // Ownership of each id is checked against the media row on the API. This only
  // confirms the caller is signed in.
  const session = await requireSession();
  if (!session) {
    return await unauthorizedActionReturn<Media[], UpdateManyMediaInput>(input);
  }

  const { update } = input;
  // `trimValues` mutates in place, and `update` and its `location` are objects the caller still holds.
  const candidate = {
    media: Array.isArray(input.media) ? [...new Set(input.media)] : input.media,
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
  };

  const t = await getTranslations();
  const validated = updateManyMediaSchema(t).safeParse(candidate);
  if (!validated.success) {
    return {
      errors: [],
      inputErrors: getObjErrorFromZod(validated.error),
      data: null,
      inputs: input,
    };
  }

  const result = await mediaService.updateMany(validated.data);
  if (result.error) {
    return {
      data: null,
      errors: await getFriendlyApiErrors(result),
      inputs: input,
    };
  }

  revalidateTag(`user-${session.id}`, "max");

  return {
    data: result.data,
    errors: null,
    inputErrors: undefined,
    inputs: input,
  };
};
