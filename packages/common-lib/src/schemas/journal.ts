import { TABLES_ENUM } from '../constants/enums';
import type { PrefixKeys, TableColumn } from '../types/database';
import type { UserSchema } from './user';
import type { JournalSchema, JournalTranslationSchema } from './generated/journal';

// Table schemas (`JournalSchema`, `JournalTranslationSchema`, `JournalCategorySchema`, `tables*`,
// `*SchemaColumns`) are generated from the migrated DB and packages/database/gen.config.ts:
// `pnpm --filter @repo/database gen:all`.
export * from './generated/journal';

/**
 * A journal joined with its translation and author. Only colliding columns are aliased
 * (see collision-prevention); aliased columns are derived from each table's schema.
 */
export type JournalWithTranslationAndUserSchema =
  JournalSchema
  & PrefixKeys<
      Pick<JournalTranslationSchema, 'id' | 'title' | 'content' | 'seo_title' | 'seo_description'>,
      't_'
    >
  & Pick<JournalTranslationSchema, 'language_code' | 'journal_id'>
  & PrefixKeys<Pick<UserSchema, 'id'>, 'u_'>
  & Pick<UserSchema, 'username' | 'name' | 'surname' | 'avatar' | 'profession'>;

export const tablesJournalWithTranslationAndUser = [
  TABLES_ENUM.JOURNALS,
  TABLES_ENUM.JOURNAL_TRANSLATIONS,
  TABLES_ENUM.USERS,
] as const;

export type JournalWithTranslationAndUserColumns = TableColumn<
  typeof tablesJournalWithTranslationAndUser,
  JournalWithTranslationAndUserSchema
>;
