"use server";

import type { ActionReturn } from "@repo/common-lib/types/response";
import type { UserData } from "@repo/common-lib/types/user-data";
import { getFriendlyApiErrors } from "@/modules/auth/helpers";
import usersService from "../users.service";

export const getUserDataAction = async (
  id: number,
): Promise<ActionReturn<UserData, undefined>> => {
  const result = await usersService.data(id);

  if (result.data) {
    return {
      data: result.data,
      errors: null,
      inputErrors: undefined,
    };
  }
  return {
    data: null,
    errors: await getFriendlyApiErrors(result),
  };
};
