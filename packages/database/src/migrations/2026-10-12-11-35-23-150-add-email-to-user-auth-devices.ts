import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter, Schema } from '../lib/facades';

const USER_AUTH_DEVICES = TABLES_ENUM.USER_AUTH_DEVICES;

/**
 * A device can now be trusted before its user exists: validating a wait-list email proves the
 * address from that browser, so the row is keyed by `email` with `user_id` NULL until the person
 * registers and claims it. Exactly one of the two identifies the row's owner, and an email can
 * hold at most one pre-validated device.
 */
const up = async () => {
  await Alter.table(USER_AUTH_DEVICES)
    .dropNotNull('user_id')
    .addColumnIfNotExists('email', 'VARCHAR(255)', { nullable: true })
    .run();
  await Schema.raw(`
    CREATE UNIQUE INDEX IF NOT EXISTS uq_user_auth_devices_email
    ON ${USER_AUTH_DEVICES} (email)
  `);
  await Alter.table(USER_AUTH_DEVICES)
    .dropConstraintIfExists('chk_user_auth_devices_owner')
    .addCheckConstraint('chk_user_auth_devices_owner', 'user_id IS NOT NULL OR email IS NOT NULL')
    .run();
};

const down = async () => {
  // Unclaimed pre-validated devices have no user and cannot survive NOT NULL again.
  await Schema.raw(`DELETE FROM ${USER_AUTH_DEVICES} WHERE user_id IS NULL`);
  await Alter.table(USER_AUTH_DEVICES).dropConstraintIfExists('chk_user_auth_devices_owner').run();
  await Schema.raw(`DROP INDEX IF EXISTS uq_user_auth_devices_email`);
  await Alter.table(USER_AUTH_DEVICES)
    .dropColumnIfExists('email')
    .setNotNull('user_id')
    .run();
};

export { up, down };
