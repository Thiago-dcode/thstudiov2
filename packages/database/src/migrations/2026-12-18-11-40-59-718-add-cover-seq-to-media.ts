import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter } from '../lib/facades';

const MEDIA = TABLES_ENUM.MEDIA;

/**
 * Video cover sequence. The api bumps `cover_requested_seq` with one conditional `UPDATE` every time
 * the artist picks a new cover and puts the new value in the job; the worker commits a cover only
 * while its job's seq is still the requested one and stamps `cover_applied_seq` with it. So the
 * last pick wins whatever order the jobs run in, and a superseded job knows to stay silent.
 *
 * Both are server-only (never in a media response). `NOT NULL DEFAULT 0` is metadata-only on
 * Postgres 11+, so existing rows get 0 without a table rewrite.
 */
const up = async () => {
  await Alter.table(MEDIA)
    .addColumnIfNotExists('cover_requested_seq', 'INTEGER', { default: 0, nullable: false })
    .addColumnIfNotExists('cover_applied_seq', 'INTEGER', { default: 0, nullable: false })
    .run();
};

const down = async () => {
  await Alter.table(MEDIA)
    .dropColumnIfExists('cover_applied_seq')
    .dropColumnIfExists('cover_requested_seq')
    .run();
};

export { up, down };
