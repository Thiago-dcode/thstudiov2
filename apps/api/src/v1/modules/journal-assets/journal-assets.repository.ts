import { Injectable } from '@nestjs/common';
import { ENUMS, type EnumType, TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import type {
  JournalAssetSchema,
  JournalLinkedEditorAssetSchema,
  JournalLinkedEditorAssetWithAltSchema,
} from '@repo/common-lib/schemas/journal-asset';
import { Query } from '@repo/database/facades';
import { rawRows } from '@repo/database/repositories/user-milestones';
import { GeneratedJournalAssetsRepository } from './generated/journal-assets.repository.base';

/** Linked asset columns: `editor_assets` is the main table (no prefix); the pivot adds `journal_id`. */
const LINKED_ASSET_SELECT = `ea.id, ea.public_id, ea.user_id, ea.type, ea.path, ea.width, ea.height, ja.journal_id`;

function normalizeLanguageCode(lang?: string | null): EnumType<'LANGUAGE_CODE'> {
  const upper = (lang ?? DEFAULT_LANGUAGE).toUpperCase();
  return (ENUMS.LANGUAGE_CODE as readonly string[]).includes(upper)
    ? (upper as EnumType<'LANGUAGE_CODE'>)
    : DEFAULT_LANGUAGE;
}

/** What a cleanup needs: the editor asset id, public id and stored key. */
export type JournalLinkedAssetKeyRow = Pick<JournalLinkedEditorAssetSchema, 'id' | 'public_id' | 'path'>;

/**
 * The `journal_assets` pivot. Rows are created by {@link link} and only ever removed through their
 * editor asset (cascade) or their journal (cascade), never on their own, so no asset is orphaned.
 */
@Injectable()
export class JournalAssetsRepository extends GeneratedJournalAssetsRepository {
  constructor() {
    super();
  }

  /** Links an editor asset to a journal. `UNIQUE(editor_asset_id)`: a second link throws. */
  async link(journalId: number, editorAssetId: number): Promise<JournalAssetSchema> {
    const result = await this.query().insertAndGet<JournalAssetSchema>(
      ['journal_id', 'editor_asset_id'],
      [journalId, editorAssetId],
    );
    if (!result) {
      throw new Error('Could not link journal asset');
    }
    return result;
  }

  /** Pivot rows of one journal, for the per-journal cap. */
  async countByJournal(journalId: number): Promise<number> {
    const result = await Query.raw(
      `SELECT COUNT(*)::int AS count FROM ${TABLES_ENUM.JOURNAL_ASSETS} WHERE journal_id = $1`,
      [journalId],
    );
    return Number(rawRows<{ count: number }>(result)[0]?.count ?? 0);
  }

  /**
   * Every asset linked to one journal (editor asset id, public id, stored key): read before a save
   * (unreferenced cleanup) and before a journal delete (the pivot cascades, the assets do not).
   */
  async findByJournal(journalId: number): Promise<JournalLinkedAssetKeyRow[]> {
    const result = await Query.raw(
      `SELECT ea.id, ea.public_id, ea.path
       FROM ${TABLES_ENUM.JOURNAL_ASSETS} ja
       INNER JOIN ${TABLES_ENUM.EDITOR_ASSETS} ea ON ea.id = ja.editor_asset_id
       WHERE ja.journal_id = $1
       ORDER BY ea.id ASC`,
      [journalId],
    );
    return rawRows<JournalLinkedAssetKeyRow>(result);
  }

  /** Batched lookup of a journal's linked assets by `editor_assets.public_id`: one query per read or save. */
  async findByJournalAndPublicIds(
    journalId: number,
    publicIds: string[],
  ): Promise<JournalLinkedEditorAssetSchema[]> {
    if (!publicIds.length) return [];
    const result = await Query.raw(
      `SELECT ${LINKED_ASSET_SELECT}
       FROM ${TABLES_ENUM.JOURNAL_ASSETS} ja
       INNER JOIN ${TABLES_ENUM.EDITOR_ASSETS} ea ON ea.id = ja.editor_asset_id
       WHERE ja.journal_id = $1 AND ea.public_id = ANY($2::varchar[])`,
      [journalId, publicIds],
    );
    return rawRows<JournalLinkedEditorAssetSchema>(result);
  }

  /**
   * Batched lookup of a journal's linked assets by `editor_assets.public_id` with localized
   * `alt_text` (`COALESCE(t_req.alt_text, t_en.alt_text)`): ONE joined query per journal read.
   */
  async findByJournalAndPublicIdsWithAlt(
    journalId: number,
    publicIds: string[],
    lang?: string | null,
  ): Promise<JournalLinkedEditorAssetWithAltSchema[]> {
    if (!publicIds.length) return [];
    const normalizedLang = normalizeLanguageCode(lang);
    const result = await Query.raw(
      `SELECT ${LINKED_ASSET_SELECT}, COALESCE(t_req.alt_text, t_en.alt_text) AS alt_text
       FROM ${TABLES_ENUM.JOURNAL_ASSETS} ja
       INNER JOIN ${TABLES_ENUM.EDITOR_ASSETS} ea ON ea.id = ja.editor_asset_id
       LEFT JOIN ${TABLES_ENUM.EDITOR_ASSET_SEO_TRANSLATIONS} t_req
         ON t_req.editor_asset_id = ea.id AND t_req.lang = $3
       LEFT JOIN ${TABLES_ENUM.EDITOR_ASSET_SEO_TRANSLATIONS} t_en
         ON t_en.editor_asset_id = ea.id AND t_en.lang = '${DEFAULT_LANGUAGE}'
       WHERE ja.journal_id = $1 AND ea.public_id = ANY($2::varchar[])`,
      [journalId, publicIds, normalizedLang],
    );
    return rawRows<JournalLinkedEditorAssetWithAltSchema>(result);
  }

  /** Stored keys of a journal's linked assets (objects under an older slug included). */
  async findPathsByJournal(journalId: number): Promise<string[]> {
    return (await this.findByJournal(journalId)).map((row) => row.path);
  }
}
