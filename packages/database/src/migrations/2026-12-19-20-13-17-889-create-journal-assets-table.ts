import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Alter, Column, Schema } from '../lib/facades';

/**
 * Pivot linking a journal to the editor assets embedded in its body.
 *
 * - `UNIQUE(editor_asset_id)`: an asset belongs to exactly one context.
 * - No `user_id`: ownership is `editor_assets.user_id` and `journals.user_id`.
 * - Deleting the journal cascades these rows only, NOT the `editor_assets` rows: the API reads the
 *   linked assets first, then deletes their objects (by stored key) and rows explicitly. Deleting an
 *   editor asset cascades its pivot row, so every removal goes through the asset, never the pivot.
 */
const up = async () => {
  await Schema.table(TABLES_ENUM.JOURNAL_ASSETS).withTimestamps().createIfNotExists([
    Column.id(),
    Column.foreignKey('journal_id', TABLES_ENUM.JOURNALS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.foreignKey('editor_asset_id', TABLES_ENUM.EDITOR_ASSETS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.uniques(['editor_asset_id'], 'uq_journal_assets_editor_asset'),
  ]);

  await Alter.table(TABLES_ENUM.JOURNAL_ASSETS).createIndex(['journal_id'], {
    name: 'idx_journal_assets_journal',
    ifNotExists: true,
  });
};

const down = async () => {
  await Schema.table(TABLES_ENUM.JOURNAL_ASSETS).dropIfExists();
};

export const gen = { entity: 'journal-asset' } as const;

export { up, down };
