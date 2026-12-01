"use server";

import type { ActionReturn } from "@repo/common-lib/types/response";
import {
  getFriendlyApiErrors,
  requireSession,
  unauthorizedActionReturn,
} from "@/modules/auth/helpers";
import aboutPageService from "../about-page.service";

export const deleteAboutPageAction = async (
  id: number,
): Promise<ActionReturn<boolean>> => {
  const session = await requireSession();
  if (!session) {
    return await unauthorizedActionReturn<boolean>();
  }

  // The API checks ownership; the id alone grants nothing.
  const response = await aboutPageService.delete(id);

  if (response.error) {
    return {
      data: null,
      errors: await getFriendlyApiErrors(response),
    };
  }

  return {
    data: true,
    errors: null,
  };
};
