import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Schema } from '../lib/facades';

const USER_MILESTONES = TABLES_ENUM.USER_MILESTONES;

/**
 * Data-only: backfills `first_collection_created` as already-claimed rows (`claimed_at = now()`,
 * `backfilled: true`) for every user who already has a listed collection. Without it, each of them
 * would get a bogus first-time row (inside the 7-day claim window, so sent to GA) on their next
 * collection save or toggle. Postgres metrics still see the real historic timestamp.
 *
 * The listed predicate is written out: `CollectionRepository.LISTED_COLLECTION_PREDICATE` in
 * apps/api (a migration can't import from apps/api). If that predicate changes later, this
 * historic backfill stays as it was.
 */
const up = async () => {
  await Schema.raw(`
    INSERT INTO ${USER_MILESTONES} (user_id, key, params, achieved_at, claimed_at)
    SELECT c.user_id, 'first_collection_created', '{"backfilled": true}'::jsonb, MIN(c.created_at), NOW()
    FROM ${TABLES_ENUM.COLLECTIONS} c
    WHERE c.blocked_at IS NULL
      AND c.is_active = true
      AND EXISTS (
        SELECT 1 FROM ${TABLES_ENUM.COLLECTION_MEDIA} cm
        INNER JOIN ${TABLES_ENUM.MEDIA} m ON m.id = cm.media_id
        WHERE cm.collection_id = c.id AND m.thumbnail IS NOT NULL
          AND m.blocked_at IS NULL AND m.is_active = true
      )
    GROUP BY c.user_id
    ON CONFLICT (user_id, key) DO NOTHING;
  `);
};

/** Only the backfilled rows: rows recorded by live code survive. */
const down = async () => {
  await Schema.raw(`
    DELETE FROM ${USER_MILESTONES}
    WHERE key = 'first_collection_created' AND params @> '{"backfilled": true}'::jsonb;
  `);
};

export { up, down };
