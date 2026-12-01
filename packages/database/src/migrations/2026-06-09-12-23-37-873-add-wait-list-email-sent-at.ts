
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter } from '../lib/facades';

const WAIT_LIST = TABLES_ENUM.WAIT_LIST;

const up = async () => {
  await Alter.table(WAIT_LIST)
    .addColumnIfNotExists('invitation_email_sent_at', 'TIMESTAMP', { nullable: true })
    .addColumnIfNotExists('welcome_email_sent_at', 'TIMESTAMP', { nullable: true })
    .addColumnIfNotExists('last_reminder_email_sent_at', 'TIMESTAMP', { nullable: true })
    .addColumnIfNotExists('reminder_count', 'SMALLINT', { default: 0 })
    .run();
};

const down = async () => {
  await Alter.table(WAIT_LIST)
    .dropColumnIfExists('reminder_count')
    .dropColumnIfExists('last_reminder_email_sent_at')
    .dropColumnIfExists('welcome_email_sent_at')
    .dropColumnIfExists('invitation_email_sent_at')
    .run();
};

export { up, down };
