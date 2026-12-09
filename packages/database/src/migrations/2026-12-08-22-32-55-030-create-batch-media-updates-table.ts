import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Column, Schema } from '../lib/facades';

const BATCH_MEDIA_UPDATES = TABLES_ENUM.BATCH_MEDIA_UPDATES;

/**
 * One row per folder batch (a media edit or a folder delete): the state of that batch. The request
 * inserts it `loading` (count 0) and enqueues the job with its id. The job sends the
 * `BATCH_MEDIA_UPDATE` notification (`entity_id` = this id) at its start and again at its end, then
 * ends the row as `success` (count written) or `error` (`error_message`, a reason code, never text
 * or a title). `processed_at` is set when the job ends, on both outcomes.
 *
 * `folder_name` is copied from the folder when the row is written, so the card keeps the name after
 * a delete. `folder_id` is set null when the folder goes (a DELETE batch removes its own folder and
 * keeps its row). The row is deleted with its user.
 *
 * The notification enum value and the table are one migration: the value is not used by any DDL
 * here (the table uses the STATUS, ACTION and ERROR_CODE enums), so it is safe in the same run on
 * PostgreSQL 12+.
 */
const up = async () => {
  await Schema.addEnumValue('NOTIFICATION_TYPE', 'BATCH_MEDIA_UPDATE');
  await Schema.createEnumIfNotExists('BATCH_MEDIA_UPDATE_STATUS');
  await Schema.createEnumIfNotExists('BATCH_MEDIA_UPDATE_ERROR_CODE');
  await Schema.createEnumIfNotExists('BATCH_MEDIA_UPDATE_ACTION');
  await Schema.table(BATCH_MEDIA_UPDATES).withTimestamps().createIfNotExists([
    Column.id(),
    Column.foreignKey('user_id', TABLES_ENUM.USERS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    // Nullable and SET NULL, not CASCADE: a DELETE batch removes its own folder and keeps its row.
    Column.foreignKey('folder_id', TABLES_ENUM.USER_FOLDERS, 'id', {
      nullable: true,
      onDelete: 'SET NULL',
    }),
    Column.enum('action', 'BATCH_MEDIA_UPDATE_ACTION', { nullable: false }),
    // The folder's name when the batch was written, so a batch (and a deleted folder's card) keeps it.
    Column.string('folder_name', 255, { nullable: false }),
    Column.boolean('include_children', { nullable: false, default: false }),
    Column.enum('status', 'BATCH_MEDIA_UPDATE_STATUS', { nullable: false }),
    Column.integer('count', { nullable: false, default: 0 }),
    Column.enum('error_message', 'BATCH_MEDIA_UPDATE_ERROR_CODE', { nullable: true }),
    Column.timestamp('processed_at', { nullable: true }),
  ]);
  await Schema.table(BATCH_MEDIA_UPDATES).createIndexIfNotExists(['user_id']);
};

const down = async () => {
  // PostgreSQL cannot drop a single enum value, so `BATCH_MEDIA_UPDATE` stays in NOTIFICATION_TYPE
  // (as the existing enum migrations do). Notification rows of that type are not removed here: once
  // the table is gone their batch is missing, so the payload reads null.
  await Schema.table(BATCH_MEDIA_UPDATES).dropIfExists();
  await Schema.dropEnumIfExists('BATCH_MEDIA_UPDATE_STATUS');
  await Schema.dropEnumIfExists('BATCH_MEDIA_UPDATE_ERROR_CODE');
  await Schema.dropEnumIfExists('BATCH_MEDIA_UPDATE_ACTION');
};

export const gen = { entity: 'batch-media-update' } as const;

export { up, down };
