import { Injectable } from '@nestjs/common';
import { AiModerationService } from '@repo/ai/services/ai-moderation-service';
import { JOB_VALIDATE_USER_REVIEW } from '@repo/common-lib/constants/queues';
import type { ValidateUserReviewJobInput } from '@repo/common-lib/types/user-review';
import { QueueConsumer } from 'src/common/messaging/queue-consumer';
import { userReviewsQueue, type UserReviewsJobs } from '@repo/messaging/queues';
import type { JobHandlers } from '@repo/messaging/services/message-service';
import { apiTraceCarrier, RequestService, type ApiLogger } from 'src/common/services/request.service';
import { UserReviewsRepository } from './user-reviews.repository';

/**
 * Checks a stored review with the AI and marks it valid when it passes. A failed AI call throws, so
 * BullMQ retries it; the review stays not valid until a verdict is recorded.
 */
@Injectable()
export class UserReviewsProcessor extends QueueConsumer<UserReviewsJobs> {
  readonly queue = userReviewsQueue;
  private readonly logger: ApiLogger;

  constructor(
    private readonly userReviewsRepository: UserReviewsRepository,
    private readonly aiModerationService: AiModerationService,
    private readonly requestService: RequestService,
  ) {
    super();
    this.logger = this.requestService.log('user-reviews', { operation: 'validate-user-review' });
  }

  readonly handlers: JobHandlers<UserReviewsJobs> = {
    [JOB_VALIDATE_USER_REVIEW]: (job) => this.validateReview(job.payload),
  };

  private async validateReview({ review_id, user_id }: ValidateUserReviewJobInput) {
    const review = await this.userReviewsRepository.findById(review_id);
    if (!review) {
      this.logger.warn('Review to validate not found, skipping', { review_id, user_id });
      return { skipped: 'not-found' };
    }
    // A retry after a success (or a repeat run) must not pay for another AI call.
    if (review.is_valid) {
      return { skipped: 'already-valid' };
    }

    // Throws on an AI failure: BullMQ retries, and the review stays not valid meanwhile.
    const verdict = await this.aiModerationService.validateReview(review, apiTraceCarrier());
    if (!verdict.is_valid) {
      this.logger.info('User review not valid', {
        review_id,
        user_id,
        not_valid_reason: verdict.not_valid_reason,
      });
      return { is_valid: false };
    }

    try {
      await this.userReviewsRepository.markValid(review_id);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        // The user already has a valid review. This one stays stored, not shown.
        this.logger.info('User review not published: user already has a valid review', { review_id, user_id });
        return { skipped: 'duplicate-valid' };
      }
      throw error;
    }

    this.logger.info('User review published', { review_id, user_id });
    return { is_valid: true };
  }
}
