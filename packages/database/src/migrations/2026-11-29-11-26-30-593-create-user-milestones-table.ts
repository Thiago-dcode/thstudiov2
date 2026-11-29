import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Column, Schema } from '../lib/facades';

const USER_MILESTONES = TABLES_ENUM.USER_MILESTONES;

/**
 * Funnel milestones the server decides (`sign_up`, `first_portfolio_published`, ...), one row per
 * (user, key). `key` is the milestone name, or `name:scope` for a scoped one
 * (`subscription_started:<stripe sub id>`). A browser claims unclaimed rows (`claimed_at IS NULL`)
 * within 7 days of `achieved_at` and sends them to GA once.
 *
 * The constraint name is lowercase on purpose (`Column.uniques` emits it unquoted). Its index
 * leads with `user_id` and covers every read (record, claim), so no extra index.
 *
 * Existing state is backfilled as already-claimed rows (`claimed_at = now()`, `backfilled: true`):
 * without it every existing user would get a bogus first-time row, and GA event, on their next
 * upload, edit or renewal. Postgres metrics still see the real historic timestamps.
 */
const up = async () => {
  await Schema.table(USER_MILESTONES).withTimestamps().createIfNotExists([
    Column.id(),
    Column.foreignKey('user_id', TABLES_ENUM.USERS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.string('key', 100, { nullable: false }),
    Column.jsonb('params', { nullable: false, default: '{}' }),
    Column.timestamp('achieved_at', { nullable: false, default: 'NOW()' }),
    Column.timestamp('claimed_at', { nullable: true }),
    Column.uniques('uc_user_milestones_user_key', ['user_id', 'key']),
  ]);

  const backfill = (select: string) =>
    Schema.raw(`
      INSERT INTO ${USER_MILESTONES} (user_id, key, params, achieved_at, claimed_at)
      ${select}
      ON CONFLICT (user_id, key) DO NOTHING;
    `);
  const BACKFILLED = `'{"backfilled": true}'::jsonb`;

  await backfill(`
    SELECT u.id, 'sign_up', ${BACKFILLED}, u.created_at, NOW()
    FROM ${TABLES_ENUM.USERS} u
    WHERE u.email_validated = true
  `);

  // `MediaHelper.isCompleted`: COMPLETED, with a completion time, not blocked.
  await backfill(`
    SELECT m.user_id, 'first_artwork_uploaded', ${BACKFILLED}, MIN(m.completed_at), NOW()
    FROM ${TABLES_ENUM.MEDIA} m
    WHERE m.status = 'COMPLETED' AND m.completed_at IS NOT NULL AND m.blocked_at IS NULL
    GROUP BY m.user_id
  `);

  // The listed predicate, written out: `listedEntitySql('p')` in apps/api/src/common/utils/public-entity.ts
  // (`PortfolioRepository.LISTED_PORTFOLIO_PREDICATE`). A migration can't import from apps/api.
  await backfill(`
    SELECT p.user_id, 'first_portfolio_published', ${BACKFILLED}, MIN(p.created_at), NOW()
    FROM ${TABLES_ENUM.PORTFOLIOS} p
    WHERE p.blocked_at IS NULL AND p.is_active = true
    GROUP BY p.user_id
  `);

  // Every `PROFILE_STATUS_FLAGS` flag as of this migration.
  await backfill(`
    SELECT ps.user_id, 'profile_completed', ${BACKFILLED}, ps.updated_at, NOW()
    FROM ${TABLES_ENUM.PROFILE_STATUS} ps
    WHERE ps.has_full_name_field = true
      AND ps.has_profession_field = true
      AND ps.has_avatar_field = true
      AND ps.has_location = true
      AND ps.has_categories = true
      AND ps.has_media = true
      AND ps.has_portfolio = true
      AND ps.has_about_page = true
  `);

  await backfill(`
    SELECT s.user_id, 'subscription_started:' || s.stripe_id, ${BACKFILLED}, s.created_at, NOW()
    FROM ${TABLES_ENUM.PLAN_SUBSCRIPTIONS} s
    WHERE s.stripe_id IS NOT NULL AND s.user_id IS NOT NULL
  `);
};

const down = async () => {
  await Schema.table(USER_MILESTONES).dropIfExists();
};

export { up, down };
