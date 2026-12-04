import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter } from '../lib/facades';

const MEDIA = TABLES_ENUM.MEDIA;

const up = async () => {
  await Alter.table(MEDIA)
    .addColumnIfNotExists('requested_to_delete_at', 'TIMESTAMP', { nullable: true })
    .addColumnIfNotExists('delete_tries', 'INTEGER', { nullable: false, default: 0 })
    .run();

  await Alter.table(MEDIA).createIndex('requested_to_delete_at', {
    name: 'idx_media_requested_to_delete_at',
    where: 'requested_to_delete_at IS NOT NULL',
  });
};

const down = async () => {
  await Alter.table(MEDIA).dropIndex('idx_media_requested_to_delete_at');
  await Alter.table(MEDIA)
    .dropColumnIfExists('delete_tries')
    .dropColumnIfExists('requested_to_delete_at')
    .run();
};

export { up, down };
