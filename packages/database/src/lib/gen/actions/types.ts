import { assertSafeSpecifier, header, toTypeName } from '../core/naming';
import type { Generator, IntrospectedColumn, IntrospectedTable } from '../core/types';

export type { IntrospectedColumn, IntrospectedTable };

/** Postgres enum types known to the project, keyed by upper-cased `udt_name`. Only the keys matter. */
export type EnumsMap = Readonly<Record<string, unknown>>;

const TIMESTAMP_COLUMNS = ['created_at', 'updated_at'] as const;

/**
 * Postgres type -> TypeScript, matching what `pg` returns with no custom type parsers:
 * 64-bit integers and `numeric` arrive as strings, so they are typed `string`, not `number`.
 */
export const PG_TO_TS: Record<string, string> = {
  integer: 'number',
  smallint: 'number',
  real: 'number',
  'double precision': 'number',
  bigint: 'string',
  numeric: 'string',
  boolean: 'boolean',
  text: 'string',
  'character varying': 'string',
  character: 'string',
  uuid: 'string',
  date: 'Date',
  'timestamp without time zone': 'Date',
  'timestamp with time zone': 'Date',
  json: 'unknown',
  jsonb: 'unknown',
};

/** Same mapping keyed by `udt_name`, which is what array element types are reported as. */
export const UDT_TO_TS: Record<string, string> = {
  int2: 'number',
  int4: 'number',
  float4: 'number',
  float8: 'number',
  int8: 'string',
  numeric: 'string',
  bool: 'boolean',
  text: 'string',
  varchar: 'string',
  bpchar: 'string',
  uuid: 'string',
  date: 'Date',
  timestamp: 'Date',
  timestamptz: 'Date',
  json: 'unknown',
  jsonb: 'unknown',
};

/** An enum created unquoted (`LANGUAGE_CODE`) is stored lower-case (`language_code`). */
export const enumKeyFor = (udtName: string, enums: EnumsMap): string | null => {
  const key = udtName.toUpperCase();
  return Object.hasOwn(enums, key) ? key : null;
};

/** The column's TypeScript type, without `| null`. */
export const columnBaseTs = (column: IntrospectedColumn, enums: EnumsMap): string => {
  if (column.data_type === 'USER-DEFINED') {
    const enumKey = enumKeyFor(column.udt_name, enums);
    // An enum missing from the map is a real gap: say so in the type instead of guessing a string.
    return enumKey ? `EnumType<'${enumKey}'>` : 'unknown /* TODO: unmapped enum ' + column.udt_name + ' */';
  }
  if (column.data_type === 'ARRAY') {
    // Array columns report the element's udt name with a leading underscore (`_int4`, `_text`).
    const udt = column.udt_name.replace(/^_/, '');
    const enumKey = enumKeyFor(udt, enums);
    const element = enumKey ? `EnumType<'${enumKey}'>` : (UDT_TO_TS[udt] ?? 'unknown');
    return `${element}[]`;
  }
  return PG_TO_TS[column.data_type] ?? 'unknown';
};

export const columnToTs = (column: IntrospectedColumn, enums: EnumsMap): string => {
  const ts = columnBaseTs(column, enums);
  return column.is_nullable === 'YES' ? `${ts} | null` : ts;
};

export const hasTimestamps = (columns: IntrospectedColumn[]): boolean =>
  TIMESTAMP_COLUMNS.every((t) => columns.some((c) => c.column_name === t));

export const tablesConstName = (typeName: string) => `tables${typeName}`;

const renderTable = ({ table, columns }: IntrospectedTable, tableKey: string, enums: EnumsMap): string => {
  const name = toTypeName(table);
  const fields = columns
    .map((c) => `  ${c.column_name}: ${columnToTs(c, enums)};`)
    .join('\n');
  const lines = [
    `export type ${name}Schema = {\n${fields}\n};`,
    hasTimestamps(columns)
      ? `export type ${name}SchemaWithoutTimestamps = Omit<${name}Schema, 'created_at' | 'updated_at'>;`
      : `export type ${name}SchemaWithoutTimestamps = ${name}Schema;`,
    `export const ${tablesConstName(name)} = [TABLES_ENUM.${tableKey}] as const;`,
    `export type ${name}SchemaColumns = TableColumn<typeof ${tablesConstName(name)}, ${name}SchemaWithoutTimestamps>;`,
  ];
  return lines.join('\n');
};

/** Finds the `TABLES_ENUM` key whose value is `table` (`user_reviews` -> `USER_REVIEWS`). */
export const tableEnumKey = (table: string, tablesEnum: Readonly<Record<string, string>>): string | null =>
  Object.entries(tablesEnum).find(([, value]) => value === table)?.[0] ?? null;

/** Same, but a missing entry is an error. */
export const requireTableEnumKey = (table: string, tablesEnum: Readonly<Record<string, string>>): string => {
  const key = tableEnumKey(table, tablesEnum);
  if (!key) {
    throw new Error(`Table "${table}" has no TABLES_ENUM entry. Add it to the \`tables\` map passed to defineGen first.`);
  }
  return key;
};

/** Specifiers of the modules exporting `TABLES_ENUM`/`EnumType` and `TableColumn`. */
export type RenderImports = {
  /** Module exporting `TABLES_ENUM` and `EnumType`. */
  enums: string;
  /** Module exporting `TableColumn`. */
  types: string;
};

export const renderSchemaFile = (
  tables: IntrospectedTable[],
  tablesEnum: Readonly<Record<string, string>>,
  imports: RenderImports,
  enums: EnumsMap,
): string => {
  assertSafeSpecifier(imports.enums, 'enums import');
  assertSafeSpecifier(imports.types, 'types import');
  const blocks = tables.map((t) => renderTable(t, requireTableEnumKey(t.table, tablesEnum), enums));
  const usesEnum = blocks.some((b) => b.includes('EnumType<'));
  const fileHeader = [
    header('types'),
    `import { ${usesEnum ? 'EnumType, ' : ''}TABLES_ENUM } from '${imports.enums}';`,
    `import type { TableColumn } from '${imports.types}';`,
  ].join('\n');
  return `${fileHeader}\n\n${blocks.join('\n\n')}\n`;
};

/** `gen:types`: `<types.out>/<entity>.ts` with one schema block per table. */
export const typesGenerator: Generator = {
  name: 'types',
  description: 'Generate TypeScript schema types (<out>/<entity>.ts) from the migrated database',
  options: [
    { flags: '-o, --out <dir>', description: 'output directory (overrides gen.config types.out)' },
    { flags: '--enums-import <module>', description: 'module exporting TABLES_ENUM and EnumType' },
    { flags: '--types-import <module>', description: 'module exporting TableColumn' },
  ],
  render: ({ spec, tables }, ctx) => ({
    files: [
      {
        path: spec.types.file,
        content: renderSchemaFile(tables, ctx.config.tables, spec.types.imports, ctx.config.enums),
        mode: 'generated',
      },
    ],
  }),
};
