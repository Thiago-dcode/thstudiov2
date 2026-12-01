import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter, Schema } from '../lib/facades';

const USERS = TABLES_ENUM.USERS;

/**
 * "Create your first portfolio" invitation drip: a daily cron emails artists with no portfolio and
 * no collection on days 1, 7 and 14 from `complete_account_invitation_started_at`, at most
 * `COMPLETE_ACCOUNT_INVITATION_STEP_DAYS.length` times (`complete_account_invitation_count`).
 * `complete_account_invitation_sent_at` is stamped on each send.
 *
 * The DB defaults are the whole contract for new rows: every creation path (sign-up, OAuth, seeds)
 * gets them without naming the columns. They are also the backfill: `LOCALTIMESTAMP` is a stable
 * function, so Postgres evaluates it once for this `ALTER` and every existing row gets the migration
 * timestamp (their sequence starts today). That is why all three columns go in one statement and
 * there is no separate `UPDATE`.
 *
 * The partial index keeps the cron's scan to users still inside the sequence.
 */
const up = async () => {
  await Alter.table(USERS)
    .addColumnIfNotExists('complete_account_invitation_started_at', 'TIMESTAMP', { default: 'LOCALTIMESTAMP' })
    .addColumnIfNotExists('complete_account_invitation_sent_at', 'TIMESTAMP', { default: 'LOCALTIMESTAMP' })
    .addColumnIfNotExists('complete_account_invitation_count', 'SMALLINT', { default: 0 })
    .run();
  await Schema.raw(`
    CREATE INDEX IF NOT EXISTS idx_users_complete_account_invitation_pending
    ON ${USERS} (complete_account_invitation_started_at)
    WHERE complete_account_invitation_count < 3
  `);
};

const down = async () => {
  await Schema.raw(`DROP INDEX IF EXISTS idx_users_complete_account_invitation_pending`);
  await Alter.table(USERS)
    .dropColumnIfExists('complete_account_invitation_count')
    .dropColumnIfExists('complete_account_invitation_sent_at')
    .dropColumnIfExists('complete_account_invitation_started_at')
    .run();
};

export { up, down };
