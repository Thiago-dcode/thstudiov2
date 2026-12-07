import { Injectable } from '@nestjs/common';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Query } from '@repo/database/facades';
import { GeneratedUserReviewPromptsRepository, USER_REVIEW_PROMPT_COLUMNS_NO_TIMESTAMPS } from './generated/user-review-prompts.repository.base';

export type UserReviewPromptRow = {
  user_id: number;
  ask_count: number;
  next_ask_at: Date | null;
  dismissed_at: Date | null;
};

@Injectable()
export class UserReviewPromptsRepository extends GeneratedUserReviewPromptsRepository {
  constructor() {
    super();
  }

  async findByUserId(userId: number): Promise<UserReviewPromptRow | null> {
    return await this._findOneBy<UserReviewPromptRow>('user_id', userId, {
      select: [...USER_REVIEW_PROMPT_COLUMNS_NO_TIMESTAMPS],
    });
  }

  /** Counts one "ask later" and sets when the dialog may show again. One row per user. */
  async recordAskLater(userId: number, nextAskAt: Date): Promise<void> {
    await Query.raw(
      `INSERT INTO ${TABLES_ENUM.USER_REVIEW_PROMPTS} (user_id, ask_count, next_ask_at)
       VALUES ($1, 1, $2)
       ON CONFLICT (user_id) DO UPDATE SET
         ask_count = ${TABLES_ENUM.USER_REVIEW_PROMPTS}.ask_count + 1,
         next_ask_at = EXCLUDED.next_ask_at,
         updated_at = NOW()`,
      [userId, nextAskAt.toISOString()],
    );
  }

  /** "Don't ask again": the dialog never shows for this user again. */
  async recordDismissed(userId: number): Promise<void> {
    await Query.raw(
      `INSERT INTO ${TABLES_ENUM.USER_REVIEW_PROMPTS} (user_id, dismissed_at)
       VALUES ($1, NOW())
       ON CONFLICT (user_id) DO UPDATE SET dismissed_at = NOW(), updated_at = NOW()`,
      [userId],
    );
  }
}
