import type { GenFlags, ResolvedEntity, ResolvedGenConfig } from './config';

/** One row of `information_schema.columns`, reduced to what the generators need. */
export type IntrospectedColumn = {
  column_name: string;
  data_type: string;
  udt_name: string;
  is_nullable: 'YES' | 'NO';
  /** `nextval(...)`, `gen_random_uuid()`, ... `null`/absent when the column has no default. */
  column_default?: string | null;
  is_identity?: 'YES' | 'NO';
};

export type IntrospectedForeignKey = { column: string; refTable: string; refColumn: string };

export type IntrospectedTable = {
  table: string;
  columns: IntrospectedColumn[];
  primaryKey?: string[];
  uniques?: string[][];
  foreignKeys?: IntrospectedForeignKey[];
};

/**
 * - `generated`: owned by the generator, lives in a `generated/` directory, starts with the header.
 * - `scaffold`: written once for the user to own; skipped when it exists.
 * - `patch`: an edit of an existing file that may only change the text between `markers`.
 */
export type GeneratedFile = {
  path: string;
  content: string;
  mode: 'generated' | 'scaffold' | 'patch';
  /** `patch` only: `[start, end]` marker pairs whose inner text may change. */
  markers?: [string, string][];
};

/** Something the user should do by hand (e.g. the lines `--register` would insert). */
export type GenNote = { path: string; label: string; lines: string[] };

export type RenderOutput = { files: GeneratedFile[]; notes?: GenNote[] };

export type GenContext = {
  config: ResolvedGenConfig;
  flags: GenFlags;
  /** Current text of a file (including patches rendered earlier in this run), or `null`. */
  read(path: string): string | null;
};

export type RenderInput = { entity: string; spec: ResolvedEntity; tables: IntrospectedTable[] };

export type Generator = {
  /** The CLI command is `gen:<name>`. */
  name: string;
  description: string;
  /** Extra commander options for `gen:<name>` (e.g. `--register`). */
  options?: { flags: string; description: string }[];
  /** `false` when the render never reads the database (no introspection, no connection). */
  needsTables?: boolean;
  render(input: RenderInput, ctx: GenContext): RenderOutput;
};

/** Console output, injected so the core has no logger dependency. */
export type GenLog = {
  info(...input: unknown[]): void;
  warn(...input: unknown[]): void;
  success(...input: unknown[]): void;
};
