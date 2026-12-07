import type { BenefitWithRedeemed } from './benefit';
import type { UserMetrics } from './user';
import type { UserReviewStatus } from './user-review';

/**
 * `GET /users/:user_id/data`: everything the atelier loads for the signed-in user in one request.
 * `metrics` is the same object `GET /users/:id/metrics` returns.
 */
export type UserData = {
  metrics: UserMetrics;
  /** The user's benefit, redeemed or not, or `null` when the user has none. */
  benefit: BenefitWithRedeemed | null;
  review: UserReviewStatus;
};
