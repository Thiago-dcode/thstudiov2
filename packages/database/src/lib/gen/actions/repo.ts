import type { ResolvedEntity } from '../core/config';
import { header, toPascal, toTypeName, toUpperSnake } from '../core/naming';
import type { Generator, IntrospectedColumn, IntrospectedTable } from '../core/types';
import { columnBaseTs, hasTimestamps, requireTableEnumKey, tablesConstName, type EnumsMap } from './types';

const TIMESTAMP_COLUMNS = new Set(['created_at', 'updated_at']);

/** Filled in by the database (identity or serial): never part of an insert. */
const isGeneratedKey = (column: IntrospectedColumn) =>
  column.is_identity === 'YES' || (column.column_default ?? '').startsWith('nextval(');

const isOptionalOnInsert = (column: IntrospectedColumn) =>
  column.is_nullable === 'YES' || (column.column_default !== null && column.column_default !== undefined);

const union = (names: string[]) => names.map((n) => `'${n}'`).join(' | ');

/** `export const <X>_COLUMNS = [...] as const satisfies ...;` */
const renderColumnList = (constName: string, table: string, columns: string[], typeName: string, schema: string) =>
  [
    `export const ${constName} = [`,
    ...columns.map((c) => `  '${table}.${c}',`),
    `] as const satisfies readonly TableColumn<typeof ${tablesConstName(typeName)}, ${schema}>[];`,
  ].join('\n');

/** Pure: the `*_COLUMNS` consts and `Insert`/`Update` types of one table. */
export const renderTableBlock = ({ table, columns }: IntrospectedTable): string => {
  const typeName = toTypeName(table);
  const prefix = toUpperSnake(typeName);
  const schema = `${typeName}Schema`;
  const all = columns.map((c) => c.column_name);
  const withoutTimestamps = hasTimestamps(columns) ? all.filter((c) => !TIMESTAMP_COLUMNS.has(c)) : all;

  const writable = columns.filter((c) => !TIMESTAMP_COLUMNS.has(c.column_name) && !isGeneratedKey(c));
  const required = writable.filter((c) => !isOptionalOnInsert(c)).map((c) => c.column_name);
  const optional = writable.filter(isOptionalOnInsert).map((c) => c.column_name);
  const insertParts = [
    ...(required.length ? [`Pick<${schema}, ${union(required)}>`] : []),
    ...(optional.length ? [`Partial<Pick<${schema}, ${union(optional)}>>`] : []),
  ];

  return [
    renderColumnList(`${prefix}_COLUMNS`, table, all, typeName, schema),
    renderColumnList(`${prefix}_COLUMNS_NO_TIMESTAMPS`, table, withoutTimestamps, typeName, `${typeName}SchemaWithoutTimestamps`),
    `/** Columns an insert must set (no default, not nullable), plus the ones it may set. */`,
    `export type ${typeName}Insert = ${insertParts.length ? insertParts.join(' & ') : 'Record<never, never>'};`,
    `export type ${typeName}Update = Partial<${typeName}Insert>;`,
  ].join('\n');
};

const renderFinder = (
  method: string,
  column: IntrospectedColumn,
  table: IntrospectedTable,
  enums: EnumsMap,
): string => {
  const typeName = toTypeName(table.table);
  const schema = `${typeName}Schema`;
  const param = column.column_name === 'id' ? 'id' : 'publicId';
  return [
    `  /** One \`${table.table}\` row by \`${column.column_name}\`, or \`null\`. */`,
    `  async ${method}<T = ${schema}>(`,
    `    ${param}: ${columnBaseTs(column, enums)},`,
    `    select: readonly TableColumn<typeof ${tablesConstName(typeName)}, ${schema}>[] = ${toUpperSnake(typeName)}_COLUMNS,`,
    `  ): Promise<T | null> {`,
    `    return (await this._findOneBy<T>('${column.column_name}', ${param}, { select: [...select] })) ?? null;`,
    `  }`,
  ].join('\n');
};

/** Pure: `generated/<module>.repository.base.ts`. */
export const renderRepoBase = (
  spec: ResolvedEntity,
  tables: IntrospectedTable[],
  maps: { tables: Readonly<Record<string, string>>; enums: EnumsMap },
): string => {
  if (!spec.repo || !spec.module || !spec.repoTable) throw new Error(`Entity "${spec.name}" has no repository output.`);
  const bound = tables.find((t) => t.table === spec.repoTable);
  if (!bound) throw new Error(`Entity "${spec.name}": repoTable "${spec.repoTable}" was not introspected.`);
  const tableKey = requireTableEnumKey(bound.table, maps.tables);
  tables.forEach((t) => requireTableEnumKey(t.table, maps.tables));

  const schemaImports = tables.flatMap((t) => {
    const typeName = toTypeName(t.table);
    return [tablesConstName(typeName), `${typeName}Schema`, `${typeName}SchemaWithoutTimestamps`];
  });
  const { imports } = spec.repo;
  const finders = [
    ['findById', 'id'],
    ['findByPublicId', 'public_id'],
  ]
    .map(([method, name]) => {
      const column = bound.columns.find((c) => c.column_name === name);
      return column ? renderFinder(method!, column, bound, maps.enums) : null;
    })
    .filter((f): f is string => f !== null);

  const className = `Generated${toPascal(spec.module)}Repository`;
  const classBody = [
    `  constructor() {`,
    `    super(TABLES_ENUM.${tableKey});`,
    `  }`,
    ...finders.flatMap((f) => ['', f]),
  ];

  return [
    header('repo'),
    `import { TABLES_ENUM } from '${imports.enums}';`,
    `import type { TableColumn } from '${imports.types}';`,
    `import { BaseRepository } from '${imports.baseRepository}';`,
    `import type {`,
    ...schemaImports.map((name) => `  ${name},`),
    `} from '${imports.schemas}';`,
    '',
    tables.map(renderTableBlock).join('\n\n'),
    '',
    `/** Typed base bound to \`${bound.table}\`. Hand-written queries go in the subclass, never here. */`,
    `export abstract class ${className} extends BaseRepository {`,
    ...classBody,
    `}`,
    '',
  ].join('\n');
};

/** `gen:repo`: the typed repository base the hand-written `<module>.repository.ts` extends. */
export const repoGenerator: Generator = {
  name: 'repo',
  description: 'Generate the typed repository base (<module>/generated/<module>.repository.base.ts)',
  render: ({ spec, tables }, ctx) =>
    spec.repo
      ? {
          files: [
            {
              path: spec.repo.file,
              content: renderRepoBase(spec, tables, { tables: ctx.config.tables, enums: ctx.config.enums }),
              mode: 'generated',
            },
          ],
        }
      : { files: [] },
};
