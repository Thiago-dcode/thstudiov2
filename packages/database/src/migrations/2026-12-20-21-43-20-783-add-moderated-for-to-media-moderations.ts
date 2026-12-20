import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter } from '../lib/facades';

const MEDIA_MODERATIONS = TABLES_ENUM.MEDIA_MODERATIONS;

/**
 * Records which asset triggered a moderation check (e.g. `user_avatar`, `user_media_42`).
 * Nullable: historical rows and callers that omit it remain NULL.
 */
const up = async () => {
  await Alter.table(MEDIA_MODERATIONS)
    .addColumnIfNotExists('moderated_for', 'VARCHAR(255)', { nullable: true })
    .run();
};

const down = async () => {
  await Alter.table(MEDIA_MODERATIONS)
    .dropColumnIfExists('moderated_for')
    .run();
};

export { up, down };
