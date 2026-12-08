import type { Mock } from 'vitest';
import path from 'node:path';
import { introspectTables, registerGenerator, resolveConfig, runGen, type GenConfig, type GenDeps, type PlannedWrite } from '../gen';
import { header } from '../gen/core/naming';
import type { IntrospectedColumn, IntrospectedTable } from '../gen/core/types';

const BASE = path.resolve(path.sep, 'proj', 'packages', 'database');
const P = (rel: string) => path.resolve(BASE, rel);

const col = (column_name: string, data_type: string, extra: Partial<IntrospectedColumn> = {}): IntrospectedColumn => ({
  column_name,
  data_type,
  udt_name: data_type,
  is_nullable: 'NO',
  column_default: null,
  is_identity: 'NO',
  ...extra,
});
const ts = 'timestamp without time zone';
const withTimestamps = (table: string, columns: IntrospectedColumn[]): IntrospectedTable => ({
  table,
  columns: [
    col('id', 'integer', { column_default: `nextval('${table}_id_seq'::regclass)` }),
    ...columns,
    col('created_at', ts, { column_default: 'CURRENT_TIMESTAMP' }),
    col('updated_at', ts, { column_default: 'CURRENT_TIMESTAMP' }),
  ],
});

const DB: Record<string, IntrospectedTable> = {
  user_reviews: withTimestamps('user_reviews', [
    col('public_id', 'uuid', { column_default: 'gen_random_uuid()' }),
    col('review', 'character varying'),
    col('rate', 'integer'),
    col('user_id', 'integer'),
  ]),
  user_review_translations: withTimestamps('user_review_translations', [
    col('lang', 'USER-DEFINED', { udt_name: 'language_code' }),
    col('review', 'character varying'),
    col('review_id', 'integer'),
  ]),
  tags: withTimestamps('tags', [col('name', 'text')]),
};

const raw = (entities: GenConfig['entities']): GenConfig => ({
  tables: { USER_REVIEWS: 'user_reviews', USER_REVIEW_TRANSLATIONS: 'user_review_translations', TAGS: 'tags' },
  enums: { LANGUAGE_CODE: ['EN'] },
  types: {
    out: '../common-lib/src/schemas/generated',
    imports: { enums: '../../constants/enums', types: '../../types/database' },
  },
  repo: {
    out: '../../apps/api/src/v1/modules/{module}/generated',
    imports: {
      enums: '@repo/common-lib/constants/enums',
      types: '@repo/common-lib/types/database',
      schemas: '@repo/common-lib/schemas/generated/{entity}',
      baseRepository: '@repo/database/repositories',
    },
  },
  module: { dir: '../../apps/api/src/v1/modules/{module}', appModule: '../../apps/api/src/app.module.ts' },
  entities,
});
const ENTITIES: GenConfig['entities'] = {
  'user-review': { tables: ['user_reviews', 'user_review_translations'], module: 'user-reviews' },
  tag: { tables: ['tags'], module: 'tags' },
};
const config = (entities = ENTITIES) => resolveConfig(raw(entities), BASE);

const APP_PATH = P('../../apps/api/src/app.module.ts');
const APP = [
  "import { Module } from '@nestjs/common';",
  '// gen:imports:start',
  '// gen:imports:end',
  'const API_V1_MODULES = [',
  '  // gen:modules:start',
  '  // gen:modules:end',
  '];',
  '@Module({ imports: API_V1_MODULES })',
  'export class AppModule {}',
  '',
].join('\n');

const FILES = {
  types: P('../common-lib/src/schemas/generated/user-review.ts'),
  repo: P('../../apps/api/src/v1/modules/user-reviews/generated/user-reviews.repository.base.ts'),
  module: P('../../apps/api/src/v1/modules/user-reviews/user-reviews.module.ts'),
  repository: P('../../apps/api/src/v1/modules/user-reviews/user-reviews.repository.ts'),
  tagTypes: P('../common-lib/src/schemas/generated/tag.ts'),
  tagRepo: P('../../apps/api/src/v1/modules/tags/generated/tags.repository.base.ts'),
};

/** In-memory disk + DB. `write` applies create/update like applyWrites. */
const fakes = (initial: Record<string, string> = { [APP_PATH]: APP }, db: Record<string, IntrospectedTable> = DB) => {
  const disk = new Map(Object.entries(initial));
  const log = { info: vi.fn(), warn: vi.fn(), success: vi.fn() };
  const deps: GenDeps = {
    introspect: vi.fn(async (tables: string[]) => tables.filter((t) => t in db).map((t) => db[t]!)),
    read: vi.fn((file: string) => disk.get(file) ?? null),
    write: vi.fn((plan: PlannedWrite[]) => {
      for (const item of plan) if (item.status === 'create' || item.status === 'update') disk.set(item.path, item.content);
    }),
    log,
  };
  return { disk, deps, log };
};
const ALL = ['types', 'repo', 'module'];
const infoLines = (log: { info: Mock }) => log.info.mock.calls.map((c) => String(c[0]));
const warnLines = (log: { warn: Mock }) => log.warn.mock.calls.map((c) => String(c[0]));

describe('runGen: write path', () => {
  it('AC-13: gen:all renders types -> repo -> module per entity and writes them in one batch', async () => {
    const { disk, deps } = fakes();
    const { plan } = await runGen({ actions: ALL, entities: ['user-review'], flags: {}, config: config() }, deps);
    expect(plan.map((p) => [p.path, p.status])).toEqual([
      [FILES.types, 'create'],
      [FILES.repo, 'create'],
      [FILES.module, 'create'],
      [FILES.repository, 'create'],
    ]);
    expect(deps.write).toHaveBeenCalledTimes(1);
    expect(disk.get(FILES.types)!.split('\n')[0]).toBe(header('types'));
    expect(disk.get(FILES.repo)!.split('\n')[0]).toBe(header('repo'));
    expect(disk.has(FILES.tagTypes)).toBe(false); // only the requested entity
  });

  it('AC-13: introspects every table once, in a single call', async () => {
    const { deps } = fakes();
    await runGen({ actions: ALL, flags: {}, config: config() }, deps);
    expect(deps.introspect).toHaveBeenCalledTimes(1);
    expect((deps.introspect as Mock).mock.calls[0][0].sort()).toEqual(['tags', 'user_review_translations', 'user_reviews']);
  });

  it('AC-13: with no entities, every manifest entity is generated', async () => {
    const { disk, deps } = fakes();
    await runGen({ actions: ALL, flags: {}, config: config() }, deps);
    expect(disk.has(FILES.types)).toBe(true);
    expect(disk.has(FILES.tagTypes)).toBe(true);
    expect(disk.has(FILES.tagRepo)).toBe(true);
  });

  it('AC-12: --register patches the app module once for several entities, between the markers', async () => {
    const { disk, deps } = fakes();
    const { plan } = await runGen({ actions: ALL, flags: { register: true }, config: config() }, deps);
    expect(plan.filter((p) => p.path === APP_PATH)).toHaveLength(1);
    const app = disk.get(APP_PATH)!;
    expect(app.match(/import \{ UserReviewsModule \} from '\.\/v1\/modules\/user-reviews\/user-reviews\.module';/g)).toHaveLength(1);
    expect(app.match(/import \{ TagsModule \} from '\.\/v1\/modules\/tags\/tags\.module';/g)).toHaveLength(1);
    expect(app).toContain('  // gen:modules:start\n  UserReviewsModule,\n  TagsModule,\n  // gen:modules:end');
  });

  it('AC-11/AC-12: a second run skips the scaffolds, leaves them byte-identical and does not touch the app module', async () => {
    const { disk, deps, log } = fakes();
    await runGen({ actions: ALL, entities: ['user-review'], flags: { register: true }, config: config() }, deps);
    disk.set(FILES.repository, `${disk.get(FILES.repository)}// user edit\n`);
    const snapshot = new Map(disk);
    log.info.mockClear();
    const { plan } = await runGen({ actions: ALL, entities: ['user-review'], flags: { register: true }, config: config() }, deps);
    expect(plan.map((p) => p.status)).toEqual(['unchanged', 'unchanged', 'skip', 'skip']);
    expect(disk).toEqual(snapshot);
    expect(infoLines(log).filter((l) => l.startsWith('skip (exists)'))).toHaveLength(2);
  });

  it('AC-12: without --register the app module is untouched and the two register lines are printed', async () => {
    const { disk, deps, log } = fakes();
    const { plan, notes } = await runGen({ actions: ['module'], entities: ['user-review'], flags: {}, config: config() }, deps);
    expect(plan.some((p) => p.path === APP_PATH)).toBe(false);
    expect(disk.get(APP_PATH)).toBe(APP);
    expect(notes).toHaveLength(1);
    const warns = warnLines(log);
    expect(warns[0]).toMatch(/^register\s/);
    expect(warns).toContain("  import { UserReviewsModule } from './v1/modules/user-reviews/user-reviews.module';");
    expect(warns).toContain('  UserReviewsModule,');
  });

  it('AC-12: --register with a missing marker exits through a thrown Error and writes nothing', async () => {
    const { disk, deps } = fakes({ [APP_PATH]: APP.replace('  // gen:modules:end\n', '') });
    await expect(
      runGen({ actions: ALL, entities: ['user-review'], flags: { register: true }, config: config() }, deps),
    ).rejects.toThrow(/Missing marker "\/\/ gen:modules:end"/);
    expect(deps.write).not.toHaveBeenCalled();
    expect(disk.size).toBe(1);
  });

  it('gen:module does not need the database', async () => {
    const { deps } = fakes();
    await runGen({ actions: ['module'], entities: ['user-review'], flags: {}, config: config() }, deps);
    expect(deps.introspect).toHaveBeenCalledWith([]);
  });
});

describe('runGen: dry-run (AC-2)', () => {
  it('AC-2: prints one line per target with its status and writes nothing', async () => {
    const { disk, deps, log } = fakes({ [APP_PATH]: APP });
    // types exists and is current, the module file exists (scaffold) -> unchanged / skip.
    const first = fakes();
    await runGen({ actions: ['types'], entities: ['user-review'], flags: {}, config: config() }, first.deps);
    disk.set(FILES.types, first.disk.get(FILES.types)!);
    disk.set(FILES.module, 'export class UserReviewsModule {}\n');
    const before = new Map(disk);

    await runGen({ actions: ALL, entities: ['user-review'], flags: { dryRun: true }, config: config() }, deps);
    expect(deps.write).not.toHaveBeenCalled();
    expect(disk).toEqual(before);
    const lines = infoLines(log);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^unchanged\s+.*user-review\.ts$/);
    expect(lines[1]).toMatch(/^create\s+.*user-reviews\.repository\.base\.ts$/);
    expect(lines[2]).toMatch(/^skip \(exists\)\s+.*user-reviews\.module\.ts$/);
    expect(lines[3]).toMatch(/^create\s+.*user-reviews\.repository\.ts$/);
    expect(warnLines(log)[0]).toMatch(/^register\s/);
  });

  it('AC-2: dry-run with --register still writes nothing (patch is planned, not applied)', async () => {
    const { disk, deps, log } = fakes();
    await runGen({ actions: ALL, entities: ['user-review'], flags: { dryRun: true, register: true }, config: config() }, deps);
    expect(deps.write).not.toHaveBeenCalled();
    expect(disk.get(APP_PATH)).toBe(APP);
    expect(infoLines(log).some((l) => /^update\s+.*app\.module\.ts$/.test(l))).toBe(true);
  });
});

describe('runGen: check (AC-3, AC-13)', () => {
  const generate = async () => {
    const f = fakes();
    await runGen({ actions: ALL, flags: { register: true }, config: config() }, f.deps);
    (f.deps.write as Mock).mockClear();
    f.log.info.mockClear();
    return f;
  };

  it('AC-3: right after gen:all, --check resolves (exit 0) and writes nothing', async () => {
    const { deps, log } = await generate();
    await expect(runGen({ actions: ALL, flags: { check: true }, config: config() }, deps)).resolves.toBeDefined();
    expect(deps.write).not.toHaveBeenCalled();
    expect(log.success).toHaveBeenLastCalledWith('Generated files are up to date.');
  });

  it('AC-3: --check passes against a CRLF checkout of the same files', async () => {
    const { disk, deps } = await generate();
    for (const [k, v] of disk) disk.set(k, v.replace(/\n/g, '\r\n'));
    await expect(runGen({ actions: ALL, flags: { check: true }, config: config() }, deps)).resolves.toBeDefined();
  });

  it('AC-3: one changed character in a generated body -> throws naming the file as stale, writes nothing', async () => {
    const { disk, deps } = await generate();
    const before = disk.get(FILES.repo)!;
    disk.set(FILES.repo, before.replace('USER_REVIEW_COLUMNS = [', 'USER_REVIEW_COLUMNZ = ['));
    const snapshot = new Map(disk);
    await expect(runGen({ actions: ALL, flags: { check: true }, config: config() }, deps)).rejects.toThrow(
      /stale .*user-reviews\.repository\.base\.ts/,
    );
    expect(deps.write).not.toHaveBeenCalled();
    expect(disk).toEqual(snapshot);
  });

  it('AC-13: --check throws on a missing generated file', async () => {
    const { disk, deps } = await generate();
    disk.delete(FILES.tagTypes);
    await expect(runGen({ actions: ALL, flags: { check: true }, config: config() }, deps)).rejects.toThrow(
      /stale .*tag\.ts \(missing\)/,
    );
  });

  it('AC-13: a missing scaffold is reported as info and does not fail --check', async () => {
    const { disk, deps, log } = await generate();
    disk.delete(FILES.repository);
    await expect(runGen({ actions: ALL, flags: { check: true }, config: config() }, deps)).resolves.toBeDefined();
    expect(infoLines(log).some((l) => /^missing \(scaffold\)\s+.*user-reviews\.repository\.ts$/.test(l))).toBe(true);
    expect(deps.write).not.toHaveBeenCalled();
  });

  it('AC-13: a scaffold edited by the user does not fail --check', async () => {
    const { disk, deps } = await generate();
    disk.set(FILES.repository, `${disk.get(FILES.repository)}// custom\n`);
    await expect(runGen({ actions: ALL, flags: { check: true }, config: config() }, deps)).resolves.toBeDefined();
  });
});

describe('runGen: all-or-nothing (AC-4, AC-5)', () => {
  it('AC-4: one existing generated target without the header -> throws the refuse message, zero files written', async () => {
    const { disk, deps } = fakes({ [APP_PATH]: APP, [FILES.repo]: 'export class Mine {}\n' });
    await expect(runGen({ actions: ALL, flags: { register: true }, config: config() }, deps)).rejects.toThrow(
      `Refusing to overwrite ${FILES.repo}: not a generated file`,
    );
    expect(deps.write).not.toHaveBeenCalled();
    expect([...disk.keys()].sort()).toEqual([APP_PATH, FILES.repo].sort());
    expect(disk.get(APP_PATH)).toBe(APP);
  });

  it('AC-4: a legacy `dbcli make:types` header is accepted and the file is updated', async () => {
    const legacy = '// GENERATED by `dbcli make:types` from the migrated database.\nexport {};\n';
    const { disk, deps } = fakes({ [APP_PATH]: APP, [FILES.types]: legacy });
    const { plan } = await runGen({ actions: ['types'], entities: ['user-review'], flags: {}, config: config() }, deps);
    expect(plan[0]!.status).toBe('update');
    expect(disk.get(FILES.types)!.split('\n')[0]).toBe(header('types'));
  });

  it('AC-5: a table missing from the DB throws the exact message and writes zero files, including other entities', async () => {
    const { disk, deps } = fakes();
    const cfg = config({ ...ENTITIES, tag: { tables: ['tags', 'nope_table'], module: 'tags' } });
    await expect(runGen({ actions: ALL, flags: {}, config: cfg }, deps)).rejects.toThrow(
      'Table "nope_table" not found in the database. Run `dbcli migrate` first.',
    );
    expect(deps.write).not.toHaveBeenCalled();
    expect([...disk.keys()]).toEqual([APP_PATH]);
  });

  it('AC-5: introspectTables itself throws the same message for a missing table (bound parameters)', async () => {
    const query = vi.fn(async (sql: string) =>
      sql.includes('information_schema.columns')
        ? { rows: [{ table_name: 'user_reviews', column_name: 'id', data_type: 'integer', udt_name: 'int4', is_nullable: 'NO' }] }
        : { rows: [] },
    );
    await expect(introspectTables(['user_reviews', 'nope_table'], query)).rejects.toThrow(
      'Table "nope_table" not found in the database. Run `dbcli migrate` first.',
    );
    for (const [sql, params] of query.mock.calls as unknown as [string, unknown[]][]) {
      expect(sql).not.toContain('nope_table');
      expect(params).toEqual([['user_reviews', 'nope_table']]);
    }
  });
});

describe('runGen: render validation before I/O (AC-6)', () => {
  const BAD_PATH = P('../common-lib/src/schemas/not-gen/bad.ts');
  beforeAll(() => {
    registerGenerator({
      name: 'test-bad-path',
      description: 'test only',
      needsTables: false,
      render: () => ({ files: [{ path: BAD_PATH, content: `${header('x')}\n`, mode: 'generated' }] }),
    });
    registerGenerator({
      name: 'test-crlf',
      description: 'test only',
      needsTables: false,
      render: ({ entity }) => ({
        files: [{ path: P(`generated/${entity}.ts`), content: `${header('x')}\r\nexport {};\r\n`, mode: 'generated' }],
      }),
    });
    registerGenerator({
      name: 'test-no-header',
      description: 'test only',
      needsTables: false,
      render: ({ entity }) => ({ files: [{ path: P(`generated/${entity}.ts`), content: 'export {};\n', mode: 'generated' }] }),
    });
  });

  it.each([
    ['test-bad-path', /not inside a generated\/ directory/],
    ['test-crlf', /CR characters/],
    ['test-no-header', /no GENERATED header/],
  ])('AC-6: %s is rejected before any file is read or written', async (action, error) => {
    const { deps } = fakes();
    await expect(runGen({ actions: [action], entities: ['tag'], flags: {}, config: config() }, deps)).rejects.toThrow(error);
    expect(deps.read).not.toHaveBeenCalled();
    expect(deps.write).not.toHaveBeenCalled();
  });
});

describe('runGen: invalid input (AC-7)', () => {
  it('AC-7: an unknown entity rejects with an Error and touches nothing', async () => {
    const { deps } = fakes();
    await expect(runGen({ actions: ALL, entities: ['nope'], flags: {}, config: config() }, deps)).rejects.toThrow(
      /Unknown entity "nope"/,
    );
    expect(deps.introspect).not.toHaveBeenCalled();
    expect(deps.write).not.toHaveBeenCalled();
  });

  it('AC-7: an unknown action rejects with an Error', async () => {
    const { deps } = fakes();
    await expect(runGen({ actions: ['nope'], flags: {}, config: config() }, deps)).rejects.toThrow(/Unknown gen action "nope"/);
  });

  it('AC-7: a bad ad hoc entity name rejects with an Error', async () => {
    const { deps } = fakes();
    await expect(
      runGen({ actions: ['types'], entities: ['Bad_Name'], flags: { tables: ['tags'] }, config: config() }, deps),
    ).rejects.toThrow(/Invalid entity name/);
    expect(deps.write).not.toHaveBeenCalled();
  });

  it('AC-7: tables passed for more than one entity reject', async () => {
    const { deps } = fakes();
    await expect(runGen({ actions: ['types'], flags: { tables: ['tags'] }, config: config() }, deps)).rejects.toThrow(
      /single entity/,
    );
  });
});

describe('runGen: logging (AC-21)', () => {
  it('AC-21: a refused run logs no error itself (the CLI handler prints the single error line)', async () => {
    const { deps, log } = fakes({ [APP_PATH]: APP, [FILES.repo]: 'hand written\n' });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(runGen({ actions: ALL, flags: {}, config: config() }, deps)).rejects.toThrow(/Refusing to overwrite/);
    expect(errorSpy).not.toHaveBeenCalled();
    expect(log.info).not.toHaveBeenCalled();
    expect(log.success).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});
