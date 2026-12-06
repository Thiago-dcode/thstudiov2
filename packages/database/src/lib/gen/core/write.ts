import fs from 'node:fs';
import path from 'node:path';
import { isGeneratedContent, normalizeText } from './naming';
import type { GeneratedFile } from './types';

export type WriteStatus = 'create' | 'update' | 'unchanged' | 'skip' | 'refuse' | 'stale';

export type PlannedWrite = {
  path: string;
  mode: GeneratedFile['mode'];
  status: WriteStatus;
  content: string;
  reason?: string;
};

export const hasGeneratedSegment = (file: string): boolean =>
  path.normalize(path.dirname(file)).split(/[\\/]/).includes('generated');

/**
 * `text` with the inside of every marker pair emptied, or `null` when a marker is missing.
 * Two texts with equal results differ only between markers.
 */
export const stripMarkerRegions = (text: string, markers: [string, string][]): string | null => {
  let out = text;
  for (const [start, end] of markers) {
    const startAt = out.indexOf(start);
    if (startAt === -1) return null;
    const endAt = out.indexOf(end, startAt + start.length);
    if (endAt === -1) return null;
    out = out.slice(0, startAt + start.length) + out.slice(endAt);
  }
  return out;
};

/** Pure: what each file would do to the disk. `refuse` means the whole batch must not be written. */
export const planWrites = (
  files: GeneratedFile[],
  read: (file: string) => string | null,
  options: { check?: boolean } = {},
): PlannedWrite[] =>
  files.map((file) => {
    const base = { path: file.path, mode: file.mode, content: file.content };
    const existing = read(file.path);

    if (file.mode === 'generated') {
      if (!hasGeneratedSegment(file.path)) {
        return { ...base, status: 'refuse', reason: `Refusing to write ${file.path}: not inside a generated/ directory` };
      }
      if (existing === null) return { ...base, status: options.check ? 'stale' : 'create', reason: options.check ? 'missing' : undefined };
      if (!isGeneratedContent(existing)) {
        return { ...base, status: 'refuse', reason: `Refusing to overwrite ${file.path}: not a generated file` };
      }
      if (normalizeText(existing) === file.content) return { ...base, status: 'unchanged' };
      return { ...base, status: options.check ? 'stale' : 'update' };
    }

    if (file.mode === 'scaffold') {
      return { ...base, status: existing === null ? 'create' : 'skip' };
    }

    // patch
    if (existing === null) return { ...base, status: 'refuse', reason: `Refusing to patch ${file.path}: file not found` };
    const markers = file.markers ?? [];
    const before = stripMarkerRegions(normalizeText(existing), markers);
    const after = stripMarkerRegions(file.content, markers);
    if (!markers.length || before === null || after === null || before !== after) {
      return { ...base, status: 'refuse', reason: `Refusing to patch ${file.path}: the change is not limited to its gen markers` };
    }
    return { ...base, status: normalizeText(existing) === file.content ? 'unchanged' : 'update' };
  });

/** Thin: writes `create`/`update` items (tmp file + rename). Call only when nothing is `refuse`. */
export const applyWrites = (plan: PlannedWrite[]): void => {
  for (const item of plan) {
    if (item.status !== 'create' && item.status !== 'update') continue;
    fs.mkdirSync(path.dirname(item.path), { recursive: true });
    const tmp = `${item.path}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, item.content);
    fs.renameSync(tmp, item.path);
  }
};

/** Thin: file text, or `null` when it does not exist. */
export const readTextFile = (file: string): string | null => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);
