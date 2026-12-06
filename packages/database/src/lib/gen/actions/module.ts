import path from 'node:path';
import type { ResolvedEntity } from '../core/config';
import { normalizeText, toPascal } from '../core/naming';
import type { GeneratedFile, Generator, GenNote } from '../core/types';

export const IMPORT_MARKERS: [string, string] = ['// gen:imports:start', '// gen:imports:end'];
export const MODULE_MARKERS: [string, string] = ['// gen:modules:start', '// gen:modules:end'];

/** `a/b/c.ts` relative to `from`, as an import specifier (`./c`, `../x/c`). */
const specifierFrom = (fromDir: string, file: string): string => {
  const relative = path.relative(fromDir, file).split(path.sep).join('/').replace(/\.ts$/, '');
  return relative.startsWith('.') ? relative : `./${relative}`;
};

export const moduleNames = (module: string) => {
  const pascal = toPascal(module);
  return {
    moduleClass: `${pascal}Module`,
    repositoryClass: `${pascal}Repository`,
    generatedClass: `Generated${pascal}Repository`,
    moduleFile: `${module}.module.ts`,
    repositoryFile: `${module}.repository.ts`,
  };
};

/** Pure: the two files the user owns afterwards. No controller, service, DTO or processor. */
export const renderModuleScaffold = (spec: ResolvedEntity): GeneratedFile[] => {
  if (!spec.module || !spec.moduleDir || !spec.repo) throw new Error(`Entity "${spec.name}" has no module output.`);
  const names = moduleNames(spec.module);
  const moduleTs = [
    `import { Module } from '@nestjs/common';`,
    `import { ${names.repositoryClass} } from './${spec.module}.repository';`,
    '',
    `@Module({`,
    `  providers: [${names.repositoryClass}],`,
    `})`,
    `export class ${names.moduleClass} {}`,
    '',
  ].join('\n');
  const repositoryTs = [
    `import { Injectable } from '@nestjs/common';`,
    `import { ${names.generatedClass} } from '${specifierFrom(spec.moduleDir, spec.repo.file)}';`,
    '',
    `@Injectable()`,
    `export class ${names.repositoryClass} extends ${names.generatedClass} {`,
    `  constructor() {`,
    `    super();`,
    `  }`,
    `}`,
    '',
  ].join('\n');
  return [
    { path: path.join(spec.moduleDir, names.moduleFile), content: moduleTs, mode: 'scaffold' },
    { path: path.join(spec.moduleDir, names.repositoryFile), content: repositoryTs, mode: 'scaffold' },
  ];
};

const isImported = (text: string, className: string) =>
  new RegExp(`import\\s*\\{[^}]*\\b${className}\\b[^}]*\\}\\s*from`).test(text);

/** Inserts `line` right before the `end` marker's line, indented like that marker. */
const insertBeforeMarker = (text: string, [start, end]: [string, string], line: string, file: string): string => {
  const startAt = text.indexOf(start);
  const endAt = startAt === -1 ? -1 : text.indexOf(end, startAt + start.length);
  if (startAt === -1) throw new Error(`Missing marker "${start}" in ${file}`);
  if (endAt === -1) throw new Error(`Missing marker "${end}" in ${file}`);
  const lineStart = text.lastIndexOf('\n', endAt) + 1;
  const indent = text.slice(lineStart, endAt);
  if (indent.trim()) throw new Error(`Marker "${end}" must be on its own line in ${file}`);
  return `${text.slice(0, lineStart)}${indent}${line}\n${text.slice(lineStart)}`;
};

/** The import line and the array entry that register `spec`'s module in the app module. */
export const registerLines = (appModulePath: string, spec: ResolvedEntity): [string, string] => {
  if (!spec.module || !spec.moduleDir) throw new Error(`Entity "${spec.name}" has no module output.`);
  const names = moduleNames(spec.module);
  const specifier = specifierFrom(path.dirname(appModulePath), path.join(spec.moduleDir, names.moduleFile));
  return [`import { ${names.moduleClass} } from '${specifier}';`, `${names.moduleClass},`];
};

/**
 * Pure: the app module with one import and one array entry added between the gen markers, or
 * `null` when the module class is already imported anywhere in the file.
 */
export const renderRegisterPatch = (
  appModuleText: string,
  appModulePath: string,
  spec: ResolvedEntity,
): { content: string; lines: string[] } | null => {
  const [importLine, entryLine] = registerLines(appModulePath, spec);
  const text = normalizeText(appModuleText);
  if (isImported(text, moduleNames(spec.module!).moduleClass)) return null;
  const withImport = insertBeforeMarker(text, IMPORT_MARKERS, importLine, appModulePath);
  return { content: insertBeforeMarker(withImport, MODULE_MARKERS, entryLine, appModulePath), lines: [importLine, entryLine] };
};

/** `gen:module`: the module + repository shell (written once) and, with `--register`, the app module entry. */
export const moduleGenerator: Generator = {
  name: 'module',
  description: 'Scaffold <module>.module.ts and <module>.repository.ts once; --register adds it to the app module',
  options: [{ flags: '--register', description: 'insert the module between the gen markers in the app module' }],
  needsTables: false,
  render: ({ spec }, ctx) => {
    if (!spec.module || !spec.moduleDir || !spec.repo) return { files: [] };
    const files = renderModuleScaffold(spec);
    const notes: GenNote[] = [];
    const appModule = ctx.config.appModule;
    if (appModule) {
      const current = ctx.read(appModule);
      if (current === null) throw new Error(`App module not found: ${appModule}`);
      if (ctx.flags.register) {
        const patch = renderRegisterPatch(current, appModule, spec);
        if (patch) files.push({ path: appModule, content: patch.content, mode: 'patch', markers: [IMPORT_MARKERS, MODULE_MARKERS] });
      } else if (!isImported(current, moduleNames(spec.module).moduleClass)) {
        notes.push({ path: appModule, label: 'register', lines: registerLines(appModule, spec) });
      }
    }
    return { files, notes };
  },
};
