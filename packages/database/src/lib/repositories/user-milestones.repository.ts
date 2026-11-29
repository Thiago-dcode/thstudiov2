import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { MILESTONE_CLAIM_WINDOW_DAYS } from '@repo/common-lib/constants/milestones';
import { ClaimedMilestoneRow } from '@repo/common-lib/types/user-milestone';
import { Query } from '../facades';
import { BaseRepository } from './base.repository';

type MilestoneParamsRecord = Record<string, string | number | boolean>;

/** `Query.raw` returns `[rows]` on some clients and a pg `QueryResult` on others. */
export const rawRows = <T>(result: any): T[] => {
  const rows = Array.isArray(result) ? result[0] : result?.rows;
  return Array.isArray(rows) ? rows : [];
};

/**
 * Nest-free user_milestones repository for API subclasses and workers. A milestone is recorded once
 * per (user, key): a second record is a no-op, never an error.
 */
export class UserMilestonesRepository extends BaseRepository {
  constructor() {
    super(TABLES_ENUM.USER_MILESTONES);
  }

  static instance() {
    return new UserMilestonesRepository();
  }

  /** Records `key` for the user. `true` when this call inserted the row, `false` when it already existed. */
  async record(userId: number, key: string, params: MilestoneParamsRecord = {}): Promise<boolean> {
    const result = await Query.raw(
      `INSERT INTO ${TABLES_ENUM.USER_MILESTONES} (user_id, key, params)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (user_id, key) DO NOTHING
       RETURNING id;`,
      [userId, key, JSON.stringify(params)],
    );
    return rawRows(result).length > 0;
  }

  /**
   * Takes the user's unsent milestones from the last `windowDays` and marks them sent, in one
   * statement. Concurrent claims can't return the same row: the second UPDATE re-checks
   * `claimed_at IS NULL` after the first commits and skips it.
   */
  async claim(
    userId: number,
    windowDays: number = MILESTONE_CLAIM_WINDOW_DAYS,
  ): Promise<ClaimedMilestoneRow[]> {
    const result = await Query.raw(
      `UPDATE ${TABLES_ENUM.USER_MILESTONES}
       SET claimed_at = NOW()
       WHERE user_id = $1
         AND claimed_at IS NULL
         AND achieved_at > NOW() - make_interval(days => $2::int)
       RETURNING key, params, achieved_at;`,
      [userId, windowDays],
    );
    return rawRows<ClaimedMilestoneRow>(result);
  }
}
