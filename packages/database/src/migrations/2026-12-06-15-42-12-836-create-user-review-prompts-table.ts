import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Column, Schema } from '../lib/facades';

const USER_REVIEW_PROMPTS = TABLES_ENUM.USER_REVIEW_PROMPTS;

/**
 * "Leave a review" reminder state for the atelier dialog, one row per user. `ask_count` counts the
 * "ask later" answers, `next_ask_at` is when the dialog may show again (NULL = right away), and
 * `dismissed_at` is set by "don't ask again" and stops the dialog for good. Deleted with the user.
 */
const up = async () => {
  await Schema.table(USER_REVIEW_PROMPTS).withTimestamps().createIfNotExists([
    Column.id(),
    Column.foreignKey('user_id', TABLES_ENUM.USERS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.integer('ask_count', { nullable: false, default: 0 }),
    Column.timestamp('next_ask_at', { nullable: true }),
    Column.timestamp('dismissed_at', { nullable: true }),
    Column.uniques(['user_id'], 'uc_user_review_prompts_user'),
  ]);
};

const down = async () => {
  await Schema.table(USER_REVIEW_PROMPTS).dropIfExists();
};

export const gen = { entity: 'user-review-prompt' } as const;

export { up, down };
