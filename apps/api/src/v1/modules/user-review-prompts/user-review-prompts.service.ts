import { Injectable } from '@nestjs/common';
import { RequestService, type ApiLogger } from 'src/common/services/request.service';
import { UserReviewPromptsRepository, type UserReviewPromptRow } from './user-review-prompts.repository';

/** Days until the dialog returns after each "ask later": 1st 7, 2nd 14, then every 30. */
export const ASK_LATER_DAYS = [7, 14, 30] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Delay after the `askCountBefore`-th "ask later" answer (0 for the first one). */
export const askLaterDelayDays = (askCountBefore: number): number =>
  ASK_LATER_DAYS[Math.min(Math.max(askCountBefore, 0), ASK_LATER_DAYS.length - 1)];

/**
 * Whether the review dialog should show now. Never when the user already reviewed, has no
 * portfolio or collection yet, dismissed it, or asked to be reminded later.
 */
export const shouldAskForReview = (input: {
  hasReview: boolean;
  hasWork: boolean;
  prompt: Pick<UserReviewPromptRow, 'next_ask_at' | 'dismissed_at'> | null;
  now: Date;
}): boolean => {
  if (input.hasReview || !input.hasWork) return false;
  if (input.prompt?.dismissed_at) return false;
  if (input.prompt?.next_ask_at && input.prompt.next_ask_at > input.now) return false;
  return true;
};

@Injectable()
export class UserReviewPromptsService {
  private readonly log: ApiLogger;

  constructor(
    private readonly userReviewPromptsRepository: UserReviewPromptsRepository,
    private readonly requestService: RequestService,
  ) {
    this.log = this.requestService.log('user-reviews', { operation: 'review-prompt' });
  }

  async askLater(userId: number): Promise<void> {
    const prompt = await this.userReviewPromptsRepository.findByUserId(userId);
    const days = askLaterDelayDays(prompt?.ask_count ?? 0);
    const nextAskAt = new Date(Date.now() + days * DAY_MS);
    await this.userReviewPromptsRepository.recordAskLater(userId, nextAskAt);
    this.log.info('Review prompt postponed', { user_id: userId, days });
  }

  async dontAskAgain(userId: number): Promise<void> {
    await this.userReviewPromptsRepository.recordDismissed(userId);
    this.log.info('Review prompt dismissed', { user_id: userId });
  }

  async shouldAsk(userId: number, input: { hasReview: boolean; hasWork: boolean }): Promise<boolean> {
    const prompt = await this.userReviewPromptsRepository.findByUserId(userId);
    return shouldAskForReview({ ...input, prompt, now: new Date() });
  }
}
