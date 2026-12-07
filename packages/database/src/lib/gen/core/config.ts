import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertSafeEntity, assertSafeName, assertSafeSpecifier } from './naming';

export type EntitySpec = {
  /** Tables read from the migrated database, in output order. */
  tables: string[];
  /** Module folder name. Defaults to the entity key; `false` skips `repo` and `module`. */
  module?: string | false;
  /** Table the generated repository is bound to. Defaults to `tables[0]`. */
  repoTable?: string;
};

export type TypesImports = { enums: string; types: string };
export type RepoImports = { enums: string; types: string; schemas: string; baseRepository: string };

/**
 * The project manifest. Everything project-specific reaches the generators through here.
 *
 * Emitted identifiers the imported modules must export:
 * - `imports.enums`: `TABLES_ENUM` and `EnumType`
 * - `imports.types`: `TableColumn`
 * - `repo.imports.schemas`: the file `gen:types` writes for the entity
 * - `repo.imports.baseRepository`: `BaseRepository`
 *
 * Paths resolve against `baseDir` (default: the current working directory). `{entity}` and
 * `{module}` are expanded per entity.
 */
export type GenConfig = {
  baseDir?: string;
  /** Table name lookup: emitted as `TABLES_ENUM.<KEY>` where `tables[KEY] === table`. */
  tables: Readonly<Record<string, string>>;
  /** Postgres enum types by upper-cased `udt_name`: emitted as `EnumType<'<KEY>'>`. */
  enums: Readonly<Record<string, unknown>>;
  types: { out: string; imports: TypesImports };
  repo?: { out: string; imports: RepoImports };
  module?: { dir: string; appModule?: string };
  entities: Record<string, EntitySpec>;
};

/** Identity, for type checking the manifest. */
export const defineGen = (config: GenConfig): GenConfig => config;

export type GenFlags = {
  dryRun?: boolean;
  check?: boolean;
  register?: boolean;
  /** `gen:types` overrides (the `make:types` flags). */
  out?: string;
  enumsImport?: string;
  typesImport?: string;
  /** Tables passed on the command line: replace (or, for an unknown entity, define) the entity's tables. */
  tables?: string[];
};

export type ResolvedEntity = {
  name: string;
  tables: string[];
  /** `null` when `module: false`. */
  module: string | null;
  repoTable: string | null;
  types: { file: string; imports: TypesImports };
  repo: { file: string; imports: RepoImports } | null;
  moduleDir: string | null;
};

export type ResolvedGenConfig = {
  baseDir: string;
  tables: Readonly<Record<string, string>>;
  enums: Readonly<Record<string, unknown>>;
  appModule: string | null;
  raw: GenConfig;
  entities: Record<string, ResolvedEntity>;
};

const expand = (template: string, vars: { entity: string; module?: string }, what: string): string => {
  const out = template.replace(/\{entity\}/g, vars.entity).replace(/\{module\}/g, vars.module ?? vars.entity);
  if (/[{}]/.test(out)) throw new Error(`Unknown placeholder in ${what}: "${template}"`);
  return out;
};

const hasGeneratedSegment = (dir: string) => path.normalize(dir).split(/[\\/]/).includes('generated');

const assertGeneratedDir = (dir: string, what: string): string => {
  if (!hasGeneratedSegment(dir)) throw new Error(`Invalid ${what}: "${dir}" has no "generated" directory segment`);
  return dir;
};

/** Pure: validates names and specifiers, expands placeholders and resolves absolute paths. */
export const resolveEntity = (
  raw: GenConfig,
  baseDir: string,
  name: string,
  spec: EntitySpec,
  flags: GenFlags = {},
): ResolvedEntity => {
  assertSafeEntity(name, 'entity name');
  const tables = flags.tables?.length ? flags.tables : spec.tables;
  if (!tables?.length) throw new Error(`Entity "${name}" has no tables.`);
  tables.forEach((t) => assertSafeName(t, 'table name'));

  const module = spec.module === false ? null : (spec.module ?? name);
  if (module !== null) assertSafeEntity(module, 'module name');
  const repoTable = module === null ? null : (spec.repoTable ?? tables[0]!);
  if (repoTable !== null && !tables.includes(repoTable)) {
    throw new Error(`Entity "${name}": repoTable "${repoTable}" is not one of its tables.`);
  }

  const vars = { entity: name, module: module ?? undefined };
  const typesOut = flags.out ? path.resolve(baseDir, flags.out) : path.resolve(baseDir, expand(raw.types.out, vars, 'types.out'));
  const typesImports = {
    enums: assertSafeSpecifier(flags.enumsImport ?? raw.types.imports.enums, 'enums import'),
    types: assertSafeSpecifier(flags.typesImport ?? raw.types.imports.types, 'types import'),
  };

  let repo: ResolvedEntity['repo'] = null;
  let moduleDir: string | null = null;
  if (module !== null) {
    if (raw.repo) {
      const repoOut = assertGeneratedDir(path.resolve(baseDir, expand(raw.repo.out, vars, 'repo.out')), 'repo.out');
      const imports = Object.fromEntries(
        Object.entries(raw.repo.imports).map(([key, value]) => [
          key,
          assertSafeSpecifier(expand(value, vars, `repo.imports.${key}`), `repo.imports.${key}`),
        ]),
      ) as RepoImports;
      repo = { file: path.join(repoOut, `${module}.repository.base.ts`), imports };
    }
    if (raw.module) moduleDir = path.resolve(baseDir, expand(raw.module.dir, vars, 'module.dir'));
  }

  return {
    name,
    tables,
    module,
    repoTable,
    types: { file: path.join(assertGeneratedDir(typesOut, 'types output directory'), `${name}.ts`), imports: typesImports },
    repo,
    moduleDir,
  };
};

/** Pure: validates the whole manifest up front, so a bad entry fails before any I/O. */
export const resolveConfig = (raw: GenConfig, baseDir: string = raw.baseDir ?? process.cwd()): ResolvedGenConfig => {
  if (!raw || typeof raw !== 'object' || !raw.entities || !raw.types) {
    throw new Error('Invalid gen config: expected defineGen({ tables, enums, types, entities, ... }).');
  }
  const entities: Record<string, ResolvedEntity> = {};
  for (const [name, spec] of Object.entries(raw.entities)) {
    entities[name] = resolveEntity(raw, baseDir, name, spec);
  }
  return {
    baseDir,
    tables: raw.tables,
    enums: raw.enums,
    appModule: raw.module?.appModule ? path.resolve(baseDir, raw.module.appModule) : null,
    raw,
    entities,
  };
};

/** The entity to render: the manifest entry, with command-line overrides applied. */
export const entityFor = (config: ResolvedGenConfig, name: string, flags: GenFlags = {}): ResolvedEntity => {
  const spec = config.raw.entities[name];
  const overridden = Boolean(flags.tables?.length || flags.out || flags.enumsImport || flags.typesImport);
  if (!spec) {
    if (!flags.tables?.length) {
      throw new Error(`Unknown entity "${name}". Add it to gen.config.ts \`entities\`, or pass its tables.`);
    }
    // Ad hoc (`make:types <entity> <tables...>`): types only, no module.
    return resolveEntity(config.raw, config.baseDir, name, { tables: flags.tables, module: false }, flags);
  }
  return overridden ? resolveEntity(config.raw, config.baseDir, name, spec, flags) : config.entities[name]!;
};

/** Thin: finds and imports the compiled manifest. */
export const loadConfig = async (file?: string): Promise<ResolvedGenConfig> => {
  const candidates = file
    ? [path.resolve(file)]
    : [path.resolve('dist', 'gen.config.js'), path.resolve('gen.config.js')];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error(file ? `Gen config not found: ${candidates[0]}` : 'No gen config found; pass --config');
  const mod = await import(pathToFileURL(found).href);
  // A CommonJS build exposes `exports.default` as `mod.default.default`.
  const raw = (mod.default?.default ?? mod.default ?? mod) as GenConfig;
  return resolveConfig(raw);
};
