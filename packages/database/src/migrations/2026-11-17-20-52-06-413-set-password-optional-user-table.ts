import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter } from '../lib/facades';

const USERS = TABLES_ENUM.USERS;

// Accounts created through an OAuth provider have no password.
const up = async () => {
  await Alter.table(USERS).dropNotNull('password').run();
};

// No backfill: inventing a password for OAuth-only accounts is not safe, so once any exist
// Postgres rejects this rollback until they are dealt with.
const down = async () => {
  // await Alter.table(USERS).setNotNull('password').run();
};

export { up, down };
