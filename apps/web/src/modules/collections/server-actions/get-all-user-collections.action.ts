"use server";

import type {
  CollectionIndexRequest,
  OwnerCollection,
} from "@repo/common-lib/types/collection";
import type { ActionReturn } from "@repo/common-lib/types/response";
import { getFriendlyApiErrors } from "@/modules/auth/helpers";
import collectionService from "@/modules/collections/collection.service";

export type GetAllUserCollectionsParams = Omit<
  CollectionIndexRequest,
  "user_id"
>;

/** The signed-in artist's collections, empty ones included. The API scopes by the session. */
export const getAllUserCollectionsAction = async (
  params?: GetAllUserCollectionsParams,
): Promise<ActionReturn<OwnerCollection[], undefined>> => {
  const result = await collectionService.findAllForOwner(params);

  if (result.data) {
    return {
      data: result.data,
      pagination: result.pagination,
      errors: null,
      inputErrors: undefined,
    };
  }

  return {
    data: null,
    errors: await getFriendlyApiErrors(result),
    inputErrors: undefined,
  };
};
