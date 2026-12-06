import path from 'node:path';
import { entityFor, type GenFlags, type ResolvedEntity, type ResolvedGenConfig } from './config';
import { isGeneratedContent } from './naming';
import { getGenerator } from './registry';
import type { GeneratedFile, GenLog, GenNote, Generator, IntrospectedTable } from './types';
import { hasGeneratedSegment, planWrites, type PlannedWrite } from './write';

export type GenDeps = {
  introspect(tables: string[]): Promise<IntrospectedTable[]>;
  read(file: string): string | null;
  write(plan: PlannedWrite[]): void;
  log: GenLog;
};

export type RunGenInput = {
  /** Generator names, in the order they run (`['types', 'repo', 'module']` for `gen:all`). */
  actions: string[];
  /** Entity names; empty or absent means every manifest entity. */
  entities?: string[];
  flags: GenFlags;
  config: ResolvedGenConfig;
};

export type RunGenResult = { plan: PlannedWrite[]; notes: GenNote[] };

const LABELS: Record<PlannedWrite['status'], string> = {
  create: 'create',
  update: 'update',
  unchanged: 'unchanged',
  skip: 'skip (exists)',
  refuse: 'refuse',
  stale: 'stale',
};

/** Render-time checks on `generated` files, before any file is read. */
const validateFiles = (files: GeneratedFile[]): void => {
  const seen = new Map<string, GeneratedFile>();
  for (const file of files) {
    if (file.mode === 'generated') {
      if (!hasGeneratedSegment(file.path)) throw new Error(`Refusing to write ${file.path}: not inside a generated/ directory`);
      if (!isGeneratedContent(file.content)) throw new Error(`Rendered ${file.path} has no GENERATED header`);
    }
    if (file.content.includes('\r')) throw new Error(`Rendered ${file.path} contains CR characters; output must be LF only`);
    if (seen.has(file.path) && file.mode !== 'patch') throw new Error(`Two outputs target ${file.path}`);
    seen.set(file.path, file);
  }
};

/**
 * Render everything, validate, plan, then write all or nothing. Every dependency is injected,
 * so the whole flow runs on fakes in tests.
 */
export const runGen = async (input: RunGenInput, deps: GenDeps): Promise<RunGenResult> => {
  const { config, flags } = input;
  const generators: Generator[] = input.actions.map(getGenerator);
  const names = input.entities?.length ? input.entities : Object.keys(config.raw.entities);
  if (!names.length) throw new Error('No entities to generate: gen.config.ts `entities` is empty.');
  if (flags.tables?.length && names.length > 1) throw new Error('Tables can only be passed for a single entity.');
  const entities: ResolvedEntity[] = names.map((name) => entityFor(config, name, flags));

  // One introspection for every table any generator needs.
  const needsTables = generators.some((g) => g.needsTables !== false);
  const wanted = needsTables ? [...new Set(entities.flatMap((e) => e.tables))] : [];
  const introspected = new Map((await deps.introspect(wanted)).map((t) => [t.table, t]));

  // Patches render against earlier patches of the same file in this run.
  const overlay = new Map<string, string>();
  const ctx = { config, flags, read: (file: string) => overlay.get(file) ?? deps.read(file) };
  const files: GeneratedFile[] = [];
  const notes: GenNote[] = [];
  for (const entity of entities) {
    const tables = needsTables
      ? entity.tables.map((t) => {
          const table = introspected.get(t);
          if (!table) throw new Error(`Table "${t}" not found in the database. Run \`dbcli migrate\` first.`);
          return table;
        })
      : [];
    for (const generator of generators) {
      const output = generator.render({ entity: entity.name, spec: entity, tables }, ctx);
      for (const file of output.files) {
        if (file.mode === 'patch') overlay.set(file.path, file.content);
        files.push(file);
      }
      notes.push(...(output.notes ?? []));
    }
  }
  // Keep only the last patch per file: it carries every earlier one.
  const lastPatch = new Map(files.filter((f) => f.mode === 'patch').map((f) => [f.path, f]));
  const batch = files.filter((f) => f.mode !== 'patch' || lastPatch.get(f.path) === f);
  validateFiles(batch);

  const plan = planWrites(batch, deps.read, { check: flags.check });
  const refused = plan.filter((p) => p.status === 'refuse');
  if (refused.length) throw new Error(refused.map((p) => p.reason).join('\n'));

  const rel = (file: string) => path.relative(config.baseDir, file) || file;
  for (const item of plan) {
    const missingScaffold = flags.check && item.mode === 'scaffold' && item.status === 'create';
    const label = missingScaffold ? 'missing (scaffold)' : LABELS[item.status];
    deps.log.info(`${label.padEnd(18)} ${rel(item.path)}${item.reason ? ` (${item.reason})` : ''}`);
  }
  for (const note of notes) {
    deps.log.warn(`${note.label.padEnd(18)} ${rel(note.path)}`);
    for (const line of note.lines) deps.log.warn(`  ${line}`);
  }

  if (flags.check) {
    const stale = plan.filter((p) => p.status === 'stale');
    if (stale.length) {
      throw new Error(
        `${stale.length} generated file(s) are stale; run gen:all:\n${stale.map((p) => `  stale ${rel(p.path)}${p.reason ? ` (${p.reason})` : ''}`).join('\n')}`,
      );
    }
    deps.log.success('Generated files are up to date.');
    return { plan, notes };
  }
  if (flags.dryRun) {
    deps.log.success('Dry run: nothing written.');
    return { plan, notes };
  }

  deps.write(plan);
  const written = plan.filter((p) => p.status === 'create' || p.status === 'update').length;
  deps.log.success(`gen: ${written} file(s) written, ${plan.length - written} unchanged or skipped.`);
  return { plan, notes };
};
