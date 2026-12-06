"use server";

import type { ActionReturn } from "@repo/common-lib/types/response";
import type {
  CreatedUserReview,
  CreateUserReviewInput,
} from "@repo/common-lib/types/user-review";
import {
  getFriendlyApiErrors,
  requireSession,
  unauthorizedActionReturn,
} from "@/modules/auth/helpers";
import {
  userReviewPromptsService,
  userReviewsService,
} from "../user-reviews.service";

/** Writes the signed-in user's one review. The API takes the author from the session. */
export const createUserReviewAction = async (
  input: CreateUserReviewInput,
): Promise<ActionReturn<CreatedUserReview, undefined>> => {
  if (!(await requireSession())) {
    return await unauthorizedActionReturn<CreatedUserReview, undefined>();
  }

  const result = await userReviewsService.create(input);
  if (result.error) {
    return { data: null, errors: await getFriendlyApiErrors(result) };
  }
  return { data: result.data!, errors: null, inputErrors: undefined };
};

/** "Ask later" on the review dialog: it returns after 7, 14, then every 30 days. */
export const askLaterReviewAction = async (): Promise<
  ActionReturn<null, undefined>
> => {
  if (!(await requireSession())) {
    return await unauthorizedActionReturn<null, undefined>();
  }

  const result = await userReviewPromptsService.askLater();
  if (result.error) {
    return { data: null, errors: await getFriendlyApiErrors(result) };
  }
  return { data: null, errors: null, inputErrors: undefined };
};

/** "Don't ask again" on the review dialog: it never returns for this user. */
export const dontAskAgainReviewAction = async (): Promise<
  ActionReturn<null, undefined>
> => {
  if (!(await requireSession())) {
    return await unauthorizedActionReturn<null, undefined>();
  }

  const result = await userReviewPromptsService.dontAskAgain();
  if (result.error) {
    return { data: null, errors: await getFriendlyApiErrors(result) };
  }
  return { data: null, errors: null, inputErrors: undefined };
};
