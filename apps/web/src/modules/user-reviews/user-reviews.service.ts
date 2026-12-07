import type { ApiResponse } from "@repo/common-lib/types/response";
import type {
  CreatedUserReview,
  CreateUserReviewInput,
} from "@repo/common-lib/types/user-review";
import { fetchApi } from "@/lib/facade/fetchApi";
import { BaseService } from "@/lib/services/base.service";

/**
 * Extends BaseService so calls carry the session token and forwarded headers. A bare `fetchApi()`
 * sends neither, and the API answers 401.
 */
class UserReviewsService extends BaseService {
  constructor() {
    super(fetchApi(), "reviews");
  }

  async create(
    body: CreateUserReviewInput,
  ): Promise<ApiResponse<CreatedUserReview>> {
    return await this.fetchApi.post({ body });
  }
}

class UserReviewPromptsService extends BaseService {
  constructor() {
    super(fetchApi(), "user-review-prompts");
  }

  async askLater(): Promise<ApiResponse<unknown>> {
    return await this.fetchApi.post({ resource: "ask-later" });
  }

  async dontAskAgain(): Promise<ApiResponse<unknown>> {
    return await this.fetchApi.post({ resource: "dont-ask-again" });
  }
}

export const userReviewsService = new UserReviewsService();
export const userReviewPromptsService = new UserReviewPromptsService();
