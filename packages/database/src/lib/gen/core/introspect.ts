import type { IntrospectedColumn, IntrospectedTable } from './types';

/** Runs a parameterised SQL statement; the caller decides which client. */
export type RawQuery = (sql: string, params: unknown[]) => Promise<unknown>;

type ColumnRow = IntrospectedColumn & { table_name: string };
type ConstraintRow = {
  table_name: string;
  constraint_name: string;
  constraint_type: 'PRIMARY KEY' | 'UNIQUE' | 'FOREIGN KEY';
  column_name: string;
  ref_table: string | null;
  ref_column: string | null;
};

const rowsOf = <T>(result: any): T[] => {
  const rows = Array.isArray(result) ? result[0] : result?.rows;
  return Array.isArray(rows) ? rows : [];
};

/** Pure: folds constraint rows (ordered by constraint, then column position) into PK, uniques and FKs. */
export const groupConstraints = (rows: ConstraintRow[]): Map<string, Pick<IntrospectedTable, 'primaryKey' | 'uniques' | 'foreignKeys'>> => {
  const byTable = new Map<string, Required<Pick<IntrospectedTable, 'primaryKey' | 'uniques' | 'foreignKeys'>>>();
  const uniqueByName = new Map<string, string[]>();
  for (const row of rows) {
    const entry = byTable.get(row.table_name) ?? { primaryKey: [], uniques: [], foreignKeys: [] };
    byTable.set(row.table_name, entry);
    if (row.constraint_type === 'PRIMARY KEY') entry.primaryKey.push(row.column_name);
    else if (row.constraint_type === 'FOREIGN KEY' && row.ref_table && row.ref_column) {
      entry.foreignKeys.push({ column: row.column_name, refTable: row.ref_table, refColumn: row.ref_column });
    } else if (row.constraint_type === 'UNIQUE') {
      const key = `${row.table_name}.${row.constraint_name}`;
      let columns = uniqueByName.get(key);
      if (!columns) {
        columns = [];
        uniqueByName.set(key, columns);
        entry.uniques.push(columns);
      }
      columns.push(row.column_name);
    }
  }
  return byTable;
};

/**
 * Reads every table in one pass (columns, then constraints). Table names are bound parameters.
 * Throws on the first requested table that does not exist.
 */
export const introspectTables = async (tables: string[], raw: RawQuery): Promise<IntrospectedTable[]> => {
  if (!tables.length) return [];
  const columnRows = rowsOf<ColumnRow>(
    await raw(
      `SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default, is_identity
         FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = ANY($1)
        ORDER BY table_name, ordinal_position`,
      [tables],
    ),
  );
  const constraintRows = rowsOf<ConstraintRow>(
    await raw(
      `SELECT tc.table_name, tc.constraint_name, tc.constraint_type, kcu.column_name,
              ccu.table_name AS ref_table, ccu.column_name AS ref_column
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu
           ON kcu.constraint_name = tc.constraint_name
          AND kcu.constraint_schema = tc.constraint_schema
          AND kcu.table_name = tc.table_name
         LEFT JOIN information_schema.constraint_column_usage ccu
           ON tc.constraint_type = 'FOREIGN KEY'
          AND ccu.constraint_name = tc.constraint_name
          AND ccu.constraint_schema = tc.constraint_schema
        WHERE tc.table_schema = 'public'
          AND tc.table_name = ANY($1)
          AND tc.constraint_type IN ('PRIMARY KEY', 'UNIQUE', 'FOREIGN KEY')
        ORDER BY tc.table_name, tc.constraint_name, kcu.ordinal_position`,
      [tables],
    ),
  );
  const constraints = groupConstraints(constraintRows);

  return tables.map((table) => {
    const columns = columnRows
      .filter((row) => row.table_name === table)
      .map(({ table_name: _table, ...column }) => column);
    if (!columns.length) throw new Error(`Table "${table}" not found in the database. Run \`dbcli migrate\` first.`);
    return { table, columns, ...(constraints.get(table) ?? { primaryKey: [], uniques: [], foreignKeys: [] }) };
  });
};
