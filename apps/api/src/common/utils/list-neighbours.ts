import type { TableName } from '@repo/common-lib/types/database';

export type ListNeighbourSide = 'next' | 'prev';

export type ListNeighbourSource = {
  /** From `TABLES_ENUM`. */
  table: TableName;
  /** The alias `listedPredicate` is written for (`c`, `s`). */
  alias: string;
  /** The entity's `LISTED_*_PREDICATE`: what its artist section page lists. */
  listedPredicate: string;
  /** Bare column names to select from the neighbour row. */
  columns: string[];
};

/**
 * SQL for the item before (`prev`) or after (`next`) one row in its artist's public section list,
 * which for a single artist, unpaginated, sorts `position ASC, created_at DESC, id DESC`. The keyset
 * must follow that ORDER BY exactly, or neighbours skip or repeat items of the list.
 *
 * The current row is joined by id (`cur`, bind `$1`, the only parameter) and compared in SQL:
 * `created_at` is a microsecond `TIMESTAMPTZ`, but `pg` hands it to JS as a millisecond `Date`, so
 * passing it back as a parameter would break ties. Comparisons are strict, so the current row is
 * never its own neighbour, and it needn't be listed itself (an owner previewing a hidden item).
 *
 * Every input is a trusted literal, never request input.
 */
export const listNeighbourSql = (
  { table, alias, listedPredicate, columns }: ListNeighbourSource,
  side: ListNeighbourSide,
): string => {
  const a = alias;
  const select = columns.map((col) => `${a}.${col}`).join(', ');
  const keyset =
    side === 'next'
      ? `(${a}.position > cur.position
          OR (${a}.position = cur.position AND (${a}.created_at, ${a}.id) < (cur.created_at, cur.id)))`
      : `(${a}.position < cur.position
          OR (${a}.position = cur.position AND (${a}.created_at, ${a}.id) > (cur.created_at, cur.id)))`;
  const order =
    side === 'next'
      ? `${a}.position ASC, ${a}.created_at DESC, ${a}.id DESC`
      : `${a}.position DESC, ${a}.created_at ASC, ${a}.id ASC`;

  return `SELECT ${select}
    FROM ${table} ${a}
    INNER JOIN ${table} cur ON cur.id = $1
    WHERE ${a}.user_id = cur.user_id AND ${listedPredicate}
      AND ${keyset}
    ORDER BY ${order}
    LIMIT 1`;
};
