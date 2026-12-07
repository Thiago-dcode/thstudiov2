import { Injectable } from '@nestjs/common';
import type { UserData } from '@repo/common-lib/types/user-data';
import { PlansService } from '../plans/plans.service';
import { ProfileStatusService } from '../profile-status/profile-status.service';
import { UserBenefitService } from '../user-benefit/user-benefit.service';
import { UserExtraDataService } from '../user-extra-data/user-extra-data.service';
import { UserReviewPromptsService } from '../user-review-prompts/user-review-prompts.service';
import { UserReviewsService } from '../user-reviews/user-reviews.service';
import { UserService } from '../users/users.service';

/**
 * Everything the atelier loads for the signed-in user in one request: the metrics (same assembly
 * as `GET /users/:id/metrics`), the benefit, and the review dialog state.
 */
@Injectable()
export class UserDataService {
  constructor(
    private readonly userExtraDataService: UserExtraDataService,
    private readonly plansService: PlansService,
    private readonly profileStatusService: ProfileStatusService,
    private readonly userService: UserService,
    private readonly userBenefitService: UserBenefitService,
    private readonly userReviewsService: UserReviewsService,
    private readonly userReviewPromptsService: UserReviewPromptsService,
  ) {}

  async get(userId: number): Promise<UserData> {
    const [extra_data, userActivePlan, profile_status, account, benefit, review] = await Promise.all([
      this.userExtraDataService.findOneByUserId(userId),
      this.plansService.findUserActivePlan(userId),
      this.profileStatusService.findOneByUserId(userId),
      this.userService.getAccountStatus(userId),
      this.userBenefitService.findCurrentByUserId(userId),
      this.reviewStatus(userId),
    ]);

    const active_plan = userActivePlan ?? (await this.plansService.findFreePlan());

    return {
      metrics: { extra_data, active_plan, profile_status, account },
      benefit,
      review,
    };
  }

  /**
   * This runs on every atelier refresh (uploads, notifications), so it stops as early as it can:
   * a user who already reviewed costs one indexed lookup, and the prompt row is only read for
   * users who could still be asked.
   */
  private async reviewStatus(userId: number): Promise<UserData['review']> {
    if (await this.userReviewsService.hasReview(userId)) {
      return { has_review: true, should_ask: false };
    }
    const hasWork = await this.userReviewsService.hasPortfolioOrCollection(userId);
    const shouldAsk =
      hasWork && (await this.userReviewPromptsService.shouldAsk(userId, { hasReview: false, hasWork }));
    return { has_review: false, should_ask: shouldAsk };
  }
}
