import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter, Column, Schema } from '../lib/facades';

/**
 * Files embedded in rich-text bodies (images from the Tiptap editor), context-agnostic: a context
 * (a journal today, maybe a portfolio later) links an asset through its own pivot table
 * (`journal_assets`). Content nodes reference a row by `public_id`; the URL is resolved from
 * `path` on every read.
 *
 * - `type` is a plain varchar validated against `EDITOR_ASSET_TYPES` in common-lib, not a pg enum,
 *   so `video`/`file` can be added later without a migration.
 * - Approved-only: the image is compressed and moderated before the row and its public object are
 *   written, so there is no status column.
 * - A user delete cascades these rows (and their pivot rows); the objects live under
 *   `users/{public_id}/`, which account deletion wipes. Deleting a context row (a journal) cascades
 *   only the pivot, so the API deletes these rows and their objects explicitly, by the stored `path`.
 */
const up = async () => {
  await Schema.table(TABLES_ENUM.EDITOR_ASSETS).withTimestamps().createIfNotExists([
    Column.id(),
    Column.uuid('public_id'),
    Column.foreignKey('user_id', TABLES_ENUM.USERS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.string('type', 20, { nullable: false }),
    Column.string('mime_type', 100, { nullable: false }),
    Column.string('path', 500, { nullable: false }),
    Column.integer('size_bytes', { nullable: false }),
    Column.integer('width', { nullable: true }),
    Column.integer('height', { nullable: true }),
  ]);

  await Alter.table(TABLES_ENUM.EDITOR_ASSETS).createIndex(['user_id'], {
    name: 'idx_editor_assets_user',
    ifNotExists: true,
  });
};

const down = async () => {
  await Schema.table(TABLES_ENUM.EDITOR_ASSETS).dropIfExists();
};

export const gen = { entity: 'editor-asset' } as const;

export { up, down };
