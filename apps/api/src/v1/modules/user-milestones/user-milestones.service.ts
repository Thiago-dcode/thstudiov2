import { Injectable } from '@nestjs/common';
import {
  MILESTONE_CLAIM_WINDOW_DAYS,
  MilestoneName,
  milestoneKey,
  milestoneNameFromKey,
} from '@repo/common-lib/constants/milestones';
import type {
  ClaimMilestonesResponse,
  ClaimedMilestone,
  MilestoneParams,
} from '@repo/common-lib/types/user-milestone';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';
import { UserMilestonesRepository } from './user-milestones.repository';

/** The call site that recorded a milestone: the `step` of every `milestone-record` line. */
export type MilestoneRecordStep =
  | 'verify-2fa'
  | 'pre-validated-device'
  | 'oauth-callback'
  | 'portfolio-create'
  | 'portfolio-update'
  | 'portfolio-status'
  | 'collection-create'
  | 'collection-update'
  | 'collection-status'
  | 'profile-status'
  | 'stripe-subscription';

/** Pivot ids a record line carries next to `user_id`. Never params, emails or tokens. */
type RecordPivots = { portfolio_id?: number; collection_id?: number; stripe_subscription_id?: string };

export type SubscriptionStartedInput = Omit<
  MilestoneParams['subscription_started'],
  'currency' | 'transaction_id'
> & { stripeSubscriptionId: string };

/**
 * The api's only way to record funnel milestones and to claim them for GA.
 *
 * Every `record*` is optional to its caller (auth, portfolio save, collection save, profile status, the Stripe
 * webhook): it catches everything, logs a `warn`, and never rejects, so a milestone can't break
 * the operation it observes.
 */
@Injectable()
export class UserMilestonesService {
  private readonly recordLog: ApiLogger;
  private readonly claimLog: ApiLogger;

  constructor(
    private readonly userMilestonesRepository: UserMilestonesRepository,
    private readonly requestService: RequestService,
  ) {
    this.recordLog = this.requestService.log('user-milestones', { operation: 'milestone-record' });
    this.claimLog = this.requestService.log('user-milestones', { operation: 'milestone-claim' });
  }

  recordSignUp(
    userId: number,
    method: MilestoneParams['sign_up']['method'],
    step: Extract<MilestoneRecordStep, 'verify-2fa' | 'pre-validated-device' | 'oauth-callback'>,
  ): Promise<boolean> {
    return this.safely('sign_up', step, userId, {}, () =>
      this.userMilestonesRepository.record(userId, milestoneKey('sign_up'), { method }),
    );
  }

  recordFirstPortfolioPublished(
    userId: number,
    portfolioId: number,
    step: Extract<MilestoneRecordStep, 'portfolio-create' | 'portfolio-update' | 'portfolio-status'>,
  ): Promise<boolean> {
    return this.safely('first_portfolio_published', step, userId, { portfolio_id: portfolioId }, () =>
      this.userMilestonesRepository.recordFirstPortfolioPublished(userId, portfolioId),
    );
  }

  recordFirstCollectionCreated(
    userId: number,
    collectionId: number,
    step: Extract<MilestoneRecordStep, 'collection-create' | 'collection-update' | 'collection-status'>,
  ): Promise<boolean> {
    return this.safely('first_collection_created', step, userId, { collection_id: collectionId }, () =>
      this.userMilestonesRepository.recordFirstCollectionCreated(userId, collectionId),
    );
  }

  recordProfileCompleted(userId: number): Promise<boolean> {
    return this.safely('profile_completed', 'profile-status', userId, {}, () =>
      this.userMilestonesRepository.record(userId, milestoneKey('profile_completed'), {}),
    );
  }

  recordSubscriptionStarted(
    userId: number,
    { stripeSubscriptionId, ...input }: SubscriptionStartedInput,
  ): Promise<boolean> {
    const params: MilestoneParams['subscription_started'] = {
      ...input,
      currency: 'EUR',
      transaction_id: stripeSubscriptionId,
    };
    return this.safely(
      'subscription_started',
      'stripe-subscription',
      userId,
      { stripe_subscription_id: stripeSubscriptionId },
      () =>
        this.userMilestonesRepository.record(
          userId,
          milestoneKey('subscription_started', stripeSubscriptionId),
          params,
        ),
    );
  }

  /**
   * Takes the user's unsent milestones of the last {@link MILESTONE_CLAIM_WINDOW_DAYS} days, once:
   * a second call returns none. Unknown keys are dropped. A DB failure propagates (exception filter).
   */
  async claim(userId: number): Promise<ClaimMilestonesResponse> {
    const rows = await this.userMilestonesRepository.claim(userId, MILESTONE_CLAIM_WINDOW_DAYS);
    const milestones: ClaimedMilestone[] = [];
    for (const row of rows) {
      const name = milestoneNameFromKey(row.key);
      if (!name) continue;
      milestones.push({
        name,
        params: row.params,
        achieved_at: new Date(row.achieved_at).toISOString(),
      } as ClaimedMilestone);
    }

    if (milestones.length > 0) {
      this.claimLog.info('Milestones claimed', {
        user_id: userId,
        count: milestones.length,
        milestones: milestones.map((milestone) => milestone.name),
      });
    }
    return { milestones };
  }

  private async safely(
    milestone: MilestoneName,
    step: MilestoneRecordStep,
    userId: number,
    pivots: RecordPivots,
    write: () => Promise<boolean>,
  ): Promise<boolean> {
    try {
      const inserted = await write();
      if (inserted) {
        this.recordLog.info('Milestone recorded', { user_id: userId, milestone, step, ...pivots });
      }
      return inserted;
    } catch (error) {
      // Only the error's name: its message could carry SQL values.
      this.recordLog.warn('Milestone record failed', {
        user_id: userId,
        milestone,
        step,
        ...pivots,
        error_name: error instanceof Error ? error.name : typeof error,
      });
      return false;
    }
  }
}
