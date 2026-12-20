import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Column, Schema } from '../lib/facades';

/**
 * Localized accessibility alt text for rich-text editor assets (`editor_assets`), generated
 * asynchronously after upload confirmation.
 */
const up = async () => {
  await Schema.table(TABLES_ENUM.EDITOR_ASSET_SEO_TRANSLATIONS).withTimestamps().createIfNotExists([
    Column.id(),
    Column.foreignKey('editor_asset_id', TABLES_ENUM.EDITOR_ASSETS, 'id', {
      nullable: false,
      onDelete: 'CASCADE',
    }),
    Column.enum('lang', 'LANGUAGE_CODE', { nullable: false }),
    Column.string('alt_text', 255, { nullable: false }),
    Column.uniques(['editor_asset_id', 'lang'], 'uq_editor_asset_seo_translations_asset_lang'),
  ]);

  await Schema.addEnumValue('LLM_USAGE_TYPE', 'GENERATE_EDITOR_ASSET_ALT_TEXT');
};

const down = async () => {
  await Schema.table(TABLES_ENUM.EDITOR_ASSET_SEO_TRANSLATIONS).dropIfExists();
};

export const gen = { entity: 'editor-asset' } as const;

export { up, down };
