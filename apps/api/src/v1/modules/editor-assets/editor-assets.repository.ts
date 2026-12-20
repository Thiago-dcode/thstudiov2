import { Injectable } from '@nestjs/common';
import { type EnumType, TABLES_ENUM } from '@repo/common-lib/constants/enums';
import type { EditorAssetSchema } from '@repo/common-lib/schemas/editor-asset';
import { Query } from '@repo/database/facades';
import { rawRows } from '@repo/database/repositories/user-milestones';
import {
  EDITOR_ASSET_COLUMNS_NO_TIMESTAMPS,
  GeneratedEditorAssetsRepository,
  type EditorAssetInsert,
} from './generated/editor-assets.repository.base';

export type EditorAssetRow = Omit<EditorAssetSchema, 'created_at' | 'updated_at'>;

/** What a removal needs: the row id, its public id and the stored key. */
export type EditorAssetKeyRow = Pick<EditorAssetSchema, 'id' | 'public_id' | 'path'>;

@Injectable()
export class EditorAssetsRepository extends GeneratedEditorAssetsRepository {
  constructor() {
    super();
  }

  /** Inserts one asset row and returns it (no timestamps). */
  async create(data: EditorAssetInsert): Promise<EditorAssetRow> {
    const result = await super._create<EditorAssetRow>(data, {
      select: [...EDITOR_ASSET_COLUMNS_NO_TIMESTAMPS],
    });
    if (!result) {
      throw new Error('Could not create editor asset');
    }
    return result;
  }

  /** Assets by `public_id` (no owner scope: callers scope through their pivot or `user_id`). */
  async findByPublicIds(publicIds: string[]): Promise<EditorAssetRow[]> {
    if (!publicIds.length) return [];
    const result = await Query.raw(
      `SELECT ${EDITOR_ASSET_COLUMNS_NO_TIMESTAMPS.join(', ')}
       FROM ${TABLES_ENUM.EDITOR_ASSETS}
       WHERE public_id = ANY($1::varchar[])`,
      [publicIds],
    );
    return rawRows<EditorAssetRow>(result);
  }

  /** One asset by `public_id`, only when `userId` owns it; `null` otherwise. */
  async findOwnedByPublicId(userId: number, publicId: string): Promise<EditorAssetKeyRow | null> {
    const result = await Query.raw(
      `SELECT id, public_id, path
       FROM ${TABLES_ENUM.EDITOR_ASSETS}
       WHERE public_id = $1 AND user_id = $2
       LIMIT 1`,
      [publicId, userId],
    );
    return rawRows<EditorAssetKeyRow>(result)[0] ?? null;
  }

  /** Deletes rows by id (their pivot rows cascade); returns how many were removed. */
  async deleteByIds(ids: number[]): Promise<number> {
    if (!ids.length) return 0;
    const result = await Query.raw(
      `DELETE FROM ${TABLES_ENUM.EDITOR_ASSETS} WHERE id = ANY($1::int[]) RETURNING id`,
      [ids],
    );
    return rawRows<{ id: number }>(result).length;
  }

  /**
   * Upserts localized `alt_text` rows for one editor asset (`UNIQUE(editor_asset_id, lang)`).
   * Deduplicates by `lang` (last write wins) so a single statement never hits the same conflict key twice.
   */
  async upsertSeoTranslations(
    editorAssetId: number,
    translations: { lang: EnumType<'LANGUAGE_CODE'>; alt_text: string }[],
  ): Promise<void> {
    if (!translations.length) return;
    const deduped = new Map<EnumType<'LANGUAGE_CODE'>, string>();
    for (const item of translations) {
      deduped.set(item.lang, item.alt_text);
    }
    const entries = [...deduped.entries()];
    const values: (string | number)[] = [];
    const placeholders = entries.map(([lang, altText], index) => {
      const base = index * 3;
      values.push(editorAssetId, lang, altText);
      return `($${base + 1}, $${base + 2}, $${base + 3})`;
    });
    await Query.raw(
      `INSERT INTO ${TABLES_ENUM.EDITOR_ASSET_SEO_TRANSLATIONS} (editor_asset_id, lang, alt_text)
       VALUES ${placeholders.join(', ')}
       ON CONFLICT (editor_asset_id, lang)
       DO UPDATE SET alt_text = EXCLUDED.alt_text, updated_at = NOW()`,
      values,
    );
  }
}
