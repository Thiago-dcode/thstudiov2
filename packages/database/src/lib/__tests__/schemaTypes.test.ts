import {
  columnToTs as columnToTsWith,
  IntrospectedColumn,
  IntrospectedTable,
  RenderImports,
  renderSchemaFile as renderSchemaFileWith,
  tableEnumKey,
} from '../gen/actions/types';
import { toTypeName } from '../gen/core/naming';

// The project maps the generator used to import itself are now injected.
const enums = { LANGUAGE_CODE: ['EN', 'ES', 'PT'] };
const DEFAULT_IMPORTS: RenderImports = {
  enums: '@repo/common-lib/constants/enums',
  types: '@repo/common-lib/types/database',
};
const columnToTs = (column: IntrospectedColumn) => columnToTsWith(column, enums);
const renderSchemaFile = (
  tables: IntrospectedTable[],
  tablesEnum: Record<string, string>,
  imports: RenderImports = DEFAULT_IMPORTS,
) => renderSchemaFileWith(tables, tablesEnum, imports, enums);

const col = (
  column_name: string,
  data_type: string,
  is_nullable: 'YES' | 'NO' = 'NO',
  udt_name = data_type,
): IntrospectedColumn => ({ column_name, data_type, udt_name, is_nullable });

describe('toTypeName', () => {
  it.each([
    ['user_reviews', 'UserReview'],
    ['user_review_translations', 'UserReviewTranslation'],
    ['categories', 'Category'],
    ['address', 'Address'],
    ['users', 'User'],
    ['status', 'Status'],
  ])('%s -> %s', (table, expected) => {
    expect(toTypeName(table)).toBe(expected);
  });
});

describe('columnToTs', () => {
  it('maps plain types and nullability', () => {
    expect(columnToTs(col('id', 'integer'))).toBe('number');
    expect(columnToTs(col('review', 'character varying'))).toBe('string');
    expect(columnToTs(col('blocked_at', 'timestamp without time zone', 'YES'))).toBe('Date | null');
  });

  it('types 64-bit ints and numeric as string (pg returns them as strings)', () => {
    expect(columnToTs(col('n', 'bigint'))).toBe('string');
    expect(columnToTs(col('n', 'numeric'))).toBe('string');
  });

  it('maps a known enum to EnumType and flags an unknown one', () => {
    expect(columnToTs(col('lang', 'USER-DEFINED', 'NO', 'language_code'))).toBe("EnumType<'LANGUAGE_CODE'>");
    expect(columnToTs(col('x', 'USER-DEFINED', 'NO', 'not_an_enum'))).toContain('TODO: unmapped enum');
  });

  it('maps array columns by element type', () => {
    expect(columnToTs(col('a', 'ARRAY', 'NO', '_int4'))).toBe('number[]');
    expect(columnToTs(col('a', 'ARRAY', 'YES', '_int8'))).toBe('string[] | null');
    expect(columnToTs(col('a', 'ARRAY', 'NO', '_language_code'))).toBe("EnumType<'LANGUAGE_CODE'>[]");
  });

  it('falls back to unknown for unmapped types', () => {
    expect(columnToTs(col('x', 'tsvector'))).toBe('unknown');
  });
});

describe('renderSchemaFile', () => {
  const tablesEnum = { USER_REVIEWS: 'user_reviews' };

  it('renders schema, without-timestamps, tables const and columns type', () => {
    const out = renderSchemaFile(
      [
        {
          table: 'user_reviews',
          columns: [
            col('id', 'integer'),
            col('review', 'character varying'),
            col('created_at', 'timestamp without time zone'),
            col('updated_at', 'timestamp without time zone'),
          ],
        },
      ],
      tablesEnum,
    );
    expect(out).toContain('export type UserReviewSchema = {');
    expect(out).toContain('  review: string;');
    expect(out).toContain("Omit<UserReviewSchema, 'created_at' | 'updated_at'>");
    expect(out).toContain('export const tablesUserReview = [TABLES_ENUM.USER_REVIEWS] as const;');
    expect(out).toContain('TableColumn<typeof tablesUserReview, UserReviewSchemaWithoutTimestamps>');
    expect(out).not.toContain('EnumType');
  });

  it('imports EnumType only when an enum column is present', () => {
    const out = renderSchemaFile(
      [{ table: 'user_reviews', columns: [col('lang', 'USER-DEFINED', 'NO', 'language_code')] }],
      tablesEnum,
    );
    expect(out).toContain("import { EnumType, TABLES_ENUM } from '@repo/common-lib/constants/enums';");
  });

  it('uses the common-lib specifiers by default and honours custom ones', () => {
    const tables = [{ table: 'user_reviews', columns: [col('id', 'integer')] }];
    expect(renderSchemaFile(tables, tablesEnum)).toContain("from '@repo/common-lib/constants/enums'");
    const custom = renderSchemaFile(tables, tablesEnum, { enums: '../../constants/enums', types: '../../types/database' });
    expect(custom).toContain("from '../../constants/enums'");
    expect(custom).toContain("from '../../types/database'");
  });

  it('refuses an import specifier that could inject code', () => {
    const tables = [{ table: 'user_reviews', columns: [col('id', 'integer')] }];
    expect(() =>
      renderSchemaFile(tables, tablesEnum, { enums: "x'; evil(); //", types: 'ok' }),
    ).toThrow(/Invalid enums import/);
  });

  it('refuses a table with no TABLES_ENUM entry', () => {
    expect(() => renderSchemaFile([{ table: 'nope', columns: [col('id', 'integer')] }], tablesEnum)).toThrow(
      /TABLES_ENUM/,
    );
  });
});

describe('tableEnumKey', () => {
  it('finds the key by value', () => {
    expect(tableEnumKey('user_reviews', { USER_REVIEWS: 'user_reviews' })).toBe('USER_REVIEWS');
    expect(tableEnumKey('x', { A: 'a' })).toBeNull();
  });
});
