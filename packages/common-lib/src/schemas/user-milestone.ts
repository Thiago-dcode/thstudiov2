import { TABLES_ENUM } from '../constants/enums';
import { TableColumn } from '../types/database';

export type UserMilestoneSchema = {
  id: number;
  user_id: number;
  /** `name` or `name:scope` (see `milestoneKey`). Unique per user. */
  key: string;
  params: Record<string, string | number | boolean>;
  achieved_at: Date;
  /** When a browser took the row to send it to GA; `null` while unsent. */
  claimed_at: Date | null;
  created_at: Date;
  updated_at: Date;
};

export type UserMilestoneSchemaWithoutTimestamps = Omit<UserMilestoneSchema, 'created_at' | 'updated_at'>;

export const tablesUserMilestone = [TABLES_ENUM.USER_MILESTONES] as const;
export type UserMilestoneSchemaColumns = TableColumn<typeof tablesUserMilestone, UserMilestoneSchemaWithoutTimestamps>;
