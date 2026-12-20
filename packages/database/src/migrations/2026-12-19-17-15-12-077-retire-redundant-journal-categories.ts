import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { Schema } from '../lib/facades';

const CATEGORIES = TABLES_ENUM.CATEGORIES;
const CATEGORY_TRANSLATIONS = TABLES_ENUM.CATEGORY_TRANSLATIONS;
const JOURNAL_CATEGORIES = TABLES_ENUM.JOURNAL_CATEGORIES;

/** Retired JOURNAL category `name` -> the kept JOURNAL category `name` that absorbs it. */
const MERGES: ReadonlyArray<readonly [retired: string, target: string]> = [
  ['Process', 'Behind the Scenes'],
  ['Case Study', 'Behind the Scenes'],
  ['Gear & Tools', 'Behind the Scenes'],
  ['Opinion', 'Essay'],
  ['POV', 'Essay'],
  ['Travel & Location', 'Field Notes'],
];

/**
 * Folds six redundant JOURNAL categories into their kept target and deletes them.
 *
 * One statement with data-modifying CTEs, so Postgres applies it atomically: journal links are
 * copied to the target first (`ON CONFLICT DO NOTHING`, a journal that had both ends with the target
 * once), then the retired links, translations and category row are deleted. Rows match by `name`
 * AND `type = 'JOURNAL'` (never by id), and a retired row is only touched when its target exists,
 * so a pair with a missing end, a fresh database, or a second run changes nothing. Journals are
 * never trimmed and journals with no category are never touched.
 */
const up = async () => {
  const values = MERGES.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(', ');
  const params = MERGES.flatMap(([retired, target]) => [retired, target]);

  await Schema.raw(
    `
    WITH merge_map (retired_name, target_name) AS (
      VALUES ${values}
    ),
    pairs AS (
      SELECT r.id AS retired_id, t.id AS target_id
      FROM merge_map m
      JOIN ${CATEGORIES} r ON r.name = m.retired_name AND r.type = 'JOURNAL'
      JOIN ${CATEGORIES} t ON t.name = m.target_name AND t.type = 'JOURNAL'
    ),
    moved AS (
      INSERT INTO ${JOURNAL_CATEGORIES} (journal_id, category_id)
      SELECT jc.journal_id, p.target_id
      FROM ${JOURNAL_CATEGORIES} jc
      JOIN pairs p ON p.retired_id = jc.category_id
      ON CONFLICT (journal_id, category_id) DO NOTHING
    ),
    removed_links AS (
      DELETE FROM ${JOURNAL_CATEGORIES} WHERE category_id IN (SELECT retired_id FROM pairs)
    ),
    removed_translations AS (
      DELETE FROM ${CATEGORY_TRANSLATIONS} WHERE category_id IN (SELECT retired_id FROM pairs)
    )
    DELETE FROM ${CATEGORIES} WHERE id IN (SELECT retired_id FROM pairs)
    `,
    params,
  );
};

const down = async () => {
  // Deleted categories and the original journal -> category links cannot be restored.
};

export { up, down };
