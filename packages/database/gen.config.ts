import { ENUMS, TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { defineGen } from './src/lib/gen';

/**
 * The `dbcli gen:*` manifest. Add one `entities` line per entity, then run
 * `pnpm --filter @repo/database gen:all --register`.
 */
export default defineGen({
  // baseDir defaults to process.cwd() (pnpm runs scripts from packages/database); all paths below resolve against it.
  tables: TABLES_ENUM, // table name -> enum key lookup for emitted `TABLES_ENUM.<KEY>`
  enums: ENUMS, // pg enum udt_name (uppercased) -> `EnumType<'<KEY>'>`
  types: {
    out: '../common-lib/src/schemas/generated',
    // Relative: the file lives inside common-lib, which cannot import itself by package name.
    imports: { enums: '../../constants/enums', types: '../../types/database' },
  },
  repo: {
    out: '../../apps/api/src/v1/modules/{module}/generated',
    imports: {
      enums: '@repo/common-lib/constants/enums',
      types: '@repo/common-lib/types/database',
      schemas: '@repo/common-lib/schemas/generated/{entity}',
      baseRepository: '@repo/database/repositories',
    },
  },
  module: {
    dir: '../../apps/api/src/v1/modules/{module}',
    appModule: '../../apps/api/src/app.module.ts',
  },
  entities: {
    'user-review': { tables: ['user_reviews', 'user_review_translations'], module: 'user-reviews' },
    'user-review-prompt': { tables: ['user_review_prompts'], module: 'user-review-prompts' },
    media: { tables: ['media', 'media_translations'], module: false },
    'batch-media-update': { tables: ['batch_media_updates'], module: 'batch-media-updates' },
    journal: { tables: ['journals', 'journal_translations', 'journal_categories'], module: 'journals' },
    'editor-asset': { tables: ['editor_assets', 'editor_asset_seo_translations'], module: 'editor-assets' },
    'journal-asset': { tables: ['journal_assets'], module: 'journal-assets' },
  },
});
