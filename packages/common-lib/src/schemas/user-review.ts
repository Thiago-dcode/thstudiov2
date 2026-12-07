import { TABLES_ENUM } from "../constants/enums";
import type { PrefixKeys, TableColumn } from "../types/database";
import type { UserSchema } from "./user";
import type { UserReviewSchema, UserReviewTranslationSchema } from "./generated/user-review";

// Table schemas (`UserReviewSchema`, `UserReviewTranslationSchema`, `tables*`, `*SchemaColumns`) are
// generated from the migrated DB and packages/database/gen.config.ts: `pnpm --filter @repo/database gen:all`.
export * from "./generated/user-review";

/**
 * A review joined with its translation and its author. Only the colliding columns are aliased
 * (see collision-prevention); the aliased half is derived from each table's schema, so an alias
 * and its type cannot drift apart.
 */
export type UserReviewWithTranslationAndUserSchema =
    UserReviewSchema
    & PrefixKeys<Pick<UserReviewTranslationSchema, 'id' | 'review'>, 't_'>   // COLLISION: id, review
    & Pick<UserReviewTranslationSchema, 'lang' | 'review_id'>
    & PrefixKeys<Pick<UserSchema, 'id'>, 'u_'>                                // COLLISION: id
    & Pick<UserSchema, 'username' | 'avatar' | 'name' | 'profession'>;

export const tablesUserReviewWithTranslationAndUser = [
    TABLES_ENUM.USER_REVIEWS,
    TABLES_ENUM.USER_REVIEW_TRANSLATIONS,
    TABLES_ENUM.USERS,
] as const;
export type UserReviewWithTranslationAndUserColumns = TableColumn<
    typeof tablesUserReviewWithTranslationAndUser,
    UserReviewWithTranslationAndUserSchema
>;
