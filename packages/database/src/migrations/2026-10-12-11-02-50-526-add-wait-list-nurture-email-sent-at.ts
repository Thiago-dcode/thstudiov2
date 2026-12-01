
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter } from '../lib/facades';

const WAIT_LIST = TABLES_ENUM.WAIT_LIST;

const up = async () => {
  await Alter.table(WAIT_LIST)
    .addColumnIfNotExists('validated_email_sent_at', 'TIMESTAMP', { nullable: true })
    .addColumnIfNotExists('follow_up_email_sent_at', 'TIMESTAMP', { nullable: true })
    .run();
};

const down = async () => {
  await Alter.table(WAIT_LIST)
    .dropColumnIfExists('follow_up_email_sent_at')
    .dropColumnIfExists('validated_email_sent_at')
    .run();
};

export { up, down };
