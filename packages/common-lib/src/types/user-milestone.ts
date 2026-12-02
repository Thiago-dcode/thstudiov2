import { MilestoneName } from '../constants/milestones';

export type MilestoneMediaType = 'image' | 'video' | 'gif';
export type MilestoneBillingCycle = 'monthly' | 'quarterly' | 'yearly' | 'lifetime';

/** The params each milestone is recorded with (and sent to GA with). */
export type MilestoneParams = {
  sign_up: { method: 'email' | 'google' };
  profile_completed: Record<string, never>;
  first_artwork_uploaded: { media_type: MilestoneMediaType; artwork_count: number };
  first_portfolio_published: { artwork_count: number; hours_since_signup: number };
  first_collection_created: { artwork_count: number; hours_since_signup: number };
  subscription_started: {
    plan_id: string;
    billing_cycle: MilestoneBillingCycle;
    value: number;
    currency: 'EUR';
    is_trial: boolean;
    transaction_id: string;
  };
};

/** A row the current user just claimed. Backfilled rows are never returned (they are claimed). */
export type ClaimedMilestone = {
  [K in MilestoneName]: { name: K; params: MilestoneParams[K]; achieved_at: string };
}[MilestoneName];

export type ClaimMilestonesResponse = { milestones: ClaimedMilestone[] };

/** A raw claimed row, before its key is mapped to a milestone name. */
export type ClaimedMilestoneRow = {
  key: string;
  params: Record<string, string | number | boolean>;
  achieved_at: Date;
};
