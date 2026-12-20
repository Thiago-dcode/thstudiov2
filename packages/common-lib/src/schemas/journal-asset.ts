import type { EditorAssetSchema } from './generated/editor-asset';
import type { JournalAssetSchema } from './generated/journal-asset';

// Table schemas (`JournalAssetSchema`, `tablesJournalAsset`, `JournalAssetSchemaColumns`) are
// generated from the migrated DB and packages/database/gen.config.ts: `pnpm --filter @repo/database gen:all`.
// `journal_assets` is the pivot between `journals` and `editor_assets`.
export * from './generated/journal-asset';

/**
 * An editor asset joined through its `journal_assets` pivot row. `editor_assets` is the main table
 * (no prefix); only the pivot's `journal_id` is selected, which collides with nothing, so no alias
 * is needed (see collision-prevention). The pivot's own `id`/`created_at` are never selected.
 */
export type JournalLinkedEditorAssetSchema = Pick<
  EditorAssetSchema,
  'id' | 'public_id' | 'user_id' | 'type' | 'path' | 'width' | 'height'
> &
  Pick<JournalAssetSchema, 'journal_id'>;
