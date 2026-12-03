import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter, Schema } from '../lib/facades';

const MEDIA = TABLES_ENUM.MEDIA;

const up = async () => {
  await Alter.table(MEDIA)
    .addColumnIfNotExists('delete_last_attempt_at', 'TIMESTAMP', { nullable: true })
    .run();

  // Existing tombstones get their original request time as the initial fair-scan cursor.
  await Schema.raw(
    `UPDATE ${MEDIA}
     SET delete_last_attempt_at = requested_to_delete_at
     WHERE requested_to_delete_at IS NOT NULL AND delete_last_attempt_at IS NULL`,
  );

  await Alter.table(MEDIA).createIndex(['delete_last_attempt_at', 'id'], {
    name: 'idx_media_delete_last_attempt_at_id',
    where: 'requested_to_delete_at IS NOT NULL',
  });
};

const down = async () => {
  await Alter.table(MEDIA).dropIndex('idx_media_delete_last_attempt_at_id');
  await Alter.table(MEDIA).dropColumnIfExists('delete_last_attempt_at').run();
};

export { up, down };
