import fs from 'node:fs';
import path from 'node:path';
import genConfig from '../../../gen.config';
import { renderRepoBase, renderTableBlock } from '../gen/actions/repo';
import { columnToTs, renderSchemaFile } from '../gen/actions/types';
import { resolveConfig } from '../gen/core/config';
import { header, normalizeText } from '../gen/core/naming';
import type { IntrospectedColumn, IntrospectedTable } from '../gen/core/types';

const PACKAGE_DIR = path.resolve(__dirname, '../../..');

const col = (
  column_name: string,
  data_type: string,
  extra: Partial<IntrospectedColumn> = {},
): IntrospectedColumn => ({
  column_name,
  data_type,
  udt_name: data_type,
  is_nullable: 'NO',
  column_default: null,
  is_identity: 'NO',
  ...extra,
});
const ts = 'timestamp without time zone';

/** Shaped like the migrated `user_reviews` / `user_review_translations` (serial id, uuid public_id with a default). */
const USER_REVIEWS: IntrospectedTable = {
  table: 'user_reviews',
  columns: [
    col('id', 'integer', { udt_name: 'int4', column_default: "nextval('user_reviews_id_seq'::regclass)" }),
    col('public_id', 'uuid', { column_default: 'gen_random_uuid()' }),
    col('review', 'character varying', { udt_name: 'varchar' }),
    col('rate', 'integer', { udt_name: 'int4' }),
    col('is_valid', 'boolean', { column_default: 'false' }),
    col('user_id', 'integer', { udt_name: 'int4' }),
    col('created_at', ts, { udt_name: 'timestamp', column_default: 'CURRENT_TIMESTAMP' }),
    col('updated_at', ts, { udt_name: 'timestamp', column_default: 'CURRENT_TIMESTAMP' }),
  ],
};
const USER_REVIEW_TRANSLATIONS: IntrospectedTable = {
  table: 'user_review_translations',
  columns: [
    col('id', 'integer', { udt_name: 'int4', column_default: "nextval('user_review_translations_id_seq'::regclass)" }),
    col('lang', 'USER-DEFINED', { udt_name: 'language_code' }),
    col('review', 'character varying', { udt_name: 'varchar' }),
    col('review_id', 'integer', { udt_name: 'int4' }),
    col('created_at', ts, { udt_name: 'timestamp', column_default: 'CURRENT_TIMESTAMP' }),
    col('updated_at', ts, { udt_name: 'timestamp', column_default: 'CURRENT_TIMESTAMP' }),
  ],
};

/** No `public_id`, no timestamps, identity id, a nullable column. */
const TAGS: IntrospectedTable = {
  table: 'tags',
  columns: [
    col('id', 'bigint', { udt_name: 'int8', is_identity: 'YES' }),
    col('name', 'character varying', { udt_name: 'varchar' }),
    col('note', 'text', { is_nullable: 'YES' }),
  ],
};

const config = resolveConfig(genConfig, PACKAGE_DIR);
const spec = config.entities['user-review']!;
const maps = { tables: config.tables, enums: config.enums };
const render = () => renderRepoBase(spec, [USER_REVIEWS, USER_REVIEW_TRANSLATIONS], maps);

describe('renderRepoBase (user-review)', () => {
  const out = render();

  it('AC-8: starts with the gen:repo header', () => {
    expect(out.split('\n')[0]).toBe(header('repo'));
  });

  it('AC-8: abstract class extends BaseRepository, bound to TABLES_ENUM.USER_REVIEWS', () => {
    expect(out).toContain('export abstract class GeneratedUserReviewsRepository extends BaseRepository {');
    expect(out).toMatch(/constructor\(\) \{\n\s+super\(TABLES_ENUM\.USER_REVIEWS\);\n\s+\}/);
  });

  it('AC-8: per table COLUMNS and COLUMNS_NO_TIMESTAMPS consts, table-qualified, with satisfies TableColumn', () => {
    expect(out).toContain('export const USER_REVIEW_COLUMNS = [');
    expect(out).toContain("  'user_reviews.id',");
    expect(out).toContain("  'user_reviews.created_at',");
    expect(out).toContain(
      '] as const satisfies readonly TableColumn<typeof tablesUserReview, UserReviewSchema>[];',
    );
    expect(out).toContain('export const USER_REVIEW_COLUMNS_NO_TIMESTAMPS = [');
    expect(out).toContain(
      '] as const satisfies readonly TableColumn<typeof tablesUserReview, UserReviewSchemaWithoutTimestamps>[];',
    );
    expect(out).toContain('export const USER_REVIEW_TRANSLATION_COLUMNS = [');
    expect(out).toContain('export const USER_REVIEW_TRANSLATION_COLUMNS_NO_TIMESTAMPS = [');
    const noTs = out.slice(out.indexOf('USER_REVIEW_COLUMNS_NO_TIMESTAMPS = ['), out.indexOf('] as const', out.indexOf('USER_REVIEW_COLUMNS_NO_TIMESTAMPS')));
    expect(noTs).not.toContain('created_at');
    expect(noTs).not.toContain('updated_at');
  });

  it('AC-8: UserReviewInsert requires review|rate|user_id, public_id and is_valid optional (they have defaults); id and timestamps omitted', () => {
    expect(out).toContain(
      "export type UserReviewInsert = Pick<UserReviewSchema, 'review' | 'rate' | 'user_id'> & Partial<Pick<UserReviewSchema, 'public_id' | 'is_valid'>>;",
    );
    expect(out).toContain('export type UserReviewUpdate = Partial<UserReviewInsert>;');
  });

  it('AC-8 (lang NOT NULL, AC-20 superseded): UserReviewTranslationInsert requires lang', () => {
    expect(out).toContain(
      "export type UserReviewTranslationInsert = Pick<UserReviewTranslationSchema, 'lang' | 'review' | 'review_id'>;",
    );
    expect(out).toContain('export type UserReviewTranslationUpdate = Partial<UserReviewTranslationInsert>;');
  });

  it('AC-8: findById(id: number) and findByPublicId(publicId: string) delegate to _findOneBy with the default columns', () => {
    expect(out).toMatch(/async findById<T = UserReviewSchema>\(\n\s+id: number,/);
    expect(out).toMatch(/async findByPublicId<T = UserReviewSchema>\(\n\s+publicId: string,/);
    expect(out).toContain("this._findOneBy<T>('id', id, { select: [...select] })");
    expect(out).toContain("this._findOneBy<T>('public_id', publicId, { select: [...select] })");
    expect(out.match(/= USER_REVIEW_COLUMNS,/g)).toHaveLength(2);
    expect(out.match(/\): Promise<T \| null> \{/g)).toHaveLength(2);
  });

  it('AC-10: imports only what it uses (each imported name is referenced in the body)', () => {
    const importBlock = out.slice(0, out.indexOf('\n\n'));
    const bodyText = out.slice(importBlock.length);
    const names = [...importBlock.matchAll(/import (?:type )?\{([^}]*)\}/g)].flatMap((m) =>
      m[1]!.split(',').map((s) => s.trim()).filter(Boolean),
    );
    expect(names).toHaveLength(9);
    expect(names).toEqual(
      expect.arrayContaining(['TABLES_ENUM', 'TableColumn', 'BaseRepository', 'tablesUserReview', 'UserReviewSchema']),
    );
    for (const name of names) expect(bodyText).toMatch(new RegExp(`\\b${name}\\b`));
    expect(importBlock).toContain("import type { TableColumn } from '@repo/common-lib/types/database';");
    expect(importBlock).toContain("import { BaseRepository } from '@repo/database/repositories';");
    expect(importBlock).toContain("} from '@repo/common-lib/schemas/generated/user-review';");
    expect(importBlock).toMatch(/^import type \{\n/m);
  });

  it('LF only, ends with a newline', () => {
    expect(out).not.toContain('\r');
    expect(out.endsWith('}\n')).toBe(true);
  });

  it('AC-8: matches the committed generated/user-reviews.repository.base.ts byte for byte (after CRLF normalisation)', () => {
    expect(normalizeText(fs.readFileSync(spec.repo!.file, 'utf8'))).toBe(out);
  });

  it('repoTable binds the class to another table of the entity', () => {
    const other = { ...spec, repoTable: 'user_review_translations' };
    const text = renderRepoBase(other, [USER_REVIEWS, USER_REVIEW_TRANSLATIONS], maps);
    expect(text).toContain('super(TABLES_ENUM.USER_REVIEW_TRANSLATIONS);');
    expect(text).toContain("/** One `user_review_translations` row by `id`, or `null`. */");
    expect(text).not.toContain('findByPublicId');
  });

  it('throws when a table has no TABLES_ENUM entry', () => {
    expect(() => renderRepoBase({ ...spec, repoTable: 'tags', tables: ['tags'] }, [TAGS], maps)).toThrow(/TABLES_ENUM/);
  });
});

describe('renderRepoBase / renderTableBlock (no public_id, no timestamps)', () => {
  const tagsMaps = { tables: { TAGS: 'tags' }, enums: {} };
  const tagsSpec = { ...spec, name: 'tag', module: 'tags', tables: ['tags'], repoTable: 'tags' };
  const out = renderRepoBase(tagsSpec, [TAGS], tagsMaps);

  it('AC-9: a table with no public_id renders no findByPublicId', () => {
    expect(out).not.toContain('findByPublicId');
    expect(out).toContain('async findById<T = TagSchema>(');
  });

  it('AC-8: findById param type follows the column type (bigint -> string)', () => {
    expect(out).toMatch(/async findById<T = TagSchema>\(\n\s+id: string,/);
  });

  it('AC-9: with no created_at/updated_at, COLUMNS_NO_TIMESTAMPS lists the same columns as COLUMNS', () => {
    const block = renderTableBlock(TAGS);
    const list = (name: string) => {
      const start = block.indexOf(`export const ${name} = [`);
      return block.slice(start, block.indexOf('] as const', start)).split('\n').slice(1).join('\n');
    };
    expect(list('TAG_COLUMNS_NO_TIMESTAMPS')).toBe(list('TAG_COLUMNS'));
    expect(list('TAG_COLUMNS')).toContain("'tags.name'");
  });

  it('AC-8: identity id omitted from Insert; nullable column optional', () => {
    expect(out).toContain("export type TagInsert = Pick<TagSchema, 'name'> & Partial<Pick<TagSchema, 'note'>>;");
  });

  it('a table with no id renders no findById', () => {
    const noId: IntrospectedTable = { table: 'tags', columns: [col('name', 'text')] };
    expect(renderRepoBase(tagsSpec, [noId], tagsMaps)).not.toContain('findById');
  });
});

describe('AC-1: types output vs the committed common-lib file', () => {
  it('renders generated/user-review.ts identical to the file on disk, with the gen:types header on line 1', () => {
    const out = renderSchemaFile([USER_REVIEWS, USER_REVIEW_TRANSLATIONS], config.tables, spec.types.imports, config.enums);
    expect(out.split('\n')[0]).toBe('// GENERATED by dbcli gen:types. Do not edit: change the migration and regenerate.');
    expect(normalizeText(fs.readFileSync(spec.types.file, 'utf8'))).toBe(out);
  });

  it('AC-20 superseded: lang is NOT NULL -> EnumType<\'LANGUAGE_CODE\'> with no | null', () => {
    const lang = USER_REVIEW_TRANSLATIONS.columns.find((c) => c.column_name === 'lang')!;
    expect(columnToTs(lang, config.enums)).toBe("EnumType<'LANGUAGE_CODE'>");
    expect(fs.readFileSync(spec.types.file, 'utf8')).toMatch(/^ {2}lang: EnumType<'LANGUAGE_CODE'>;$/m);
  });
});

describe('AC-16: maps are injected, not imported', () => {
  it('columnToTs uses the enums map it is given', () => {
    const c = col('kind', 'USER-DEFINED', { udt_name: 'foo_kind' });
    expect(columnToTs(c, { FOO_KIND: [] })).toBe("EnumType<'FOO_KIND'>");
    expect(columnToTs(c, {})).toContain('TODO: unmapped enum');
  });

  it('renderSchemaFile uses the tables map it is given', () => {
    const out = renderSchemaFile([TAGS], { CUSTOM_TAGS_KEY: 'tags' }, { enums: 'e', types: 't' }, {});
    expect(out).toContain('export const tablesTag = [TABLES_ENUM.CUSTOM_TAGS_KEY] as const;');
  });
});
