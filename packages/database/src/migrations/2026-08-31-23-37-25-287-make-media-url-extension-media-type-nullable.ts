import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter, Schema } from '../lib/facades';

const MEDIA = TABLES_ENUM.MEDIA;

const up = async () => {
  await Alter.table(MEDIA)
    .dropNotNull('url')
    .dropNotNull('extension')
    .dropNotNull('media_type')
    .run();
};

const down = async () => {
  await Schema.raw(
    `UPDATE ${MEDIA} SET url = 'pending/' || public_id WHERE url IS NULL`,
  );
  await Schema.raw(`UPDATE ${MEDIA} SET extension = '' WHERE extension IS NULL`);
  await Schema.raw(
    `UPDATE ${MEDIA} SET media_type = 'IMAGE' WHERE media_type IS NULL`,
  );
  await Alter.table(MEDIA)
    .setNotNull('url')
    .setNotNull('extension')
    .setNotNull('media_type')
    .run();
};

export { up, down };
