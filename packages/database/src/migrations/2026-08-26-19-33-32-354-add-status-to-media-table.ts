import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter, Schema } from '../lib/facades';

const MEDIA = TABLES_ENUM.MEDIA;

const up = async () => {
  await Schema.dropEnumIfExists('MEDIA_STATUS');
  await Schema.createEnumIfNotExists('MEDIA_STATUS');
  await Alter.table(MEDIA)
    .addColumnIfNotExists('status', 'MEDIA_STATUS', { default: 'COMPLETED' })
    .addColumnIfNotExists('completed_at', 'TIMESTAMP', { nullable: true })
    .addColumnIfNotExists('failed_reason', 'VARCHAR(255)', { nullable: true })
    .run();
};

const down = async () => {
  await Alter.table(MEDIA)
    .dropColumnIfExists('failed_reason')
    .dropColumnIfExists('completed_at')
    .dropColumnIfExists('status')
    .run();
  await Schema.dropEnumIfExists('MEDIA_STATUS');
};

export { up, down };
