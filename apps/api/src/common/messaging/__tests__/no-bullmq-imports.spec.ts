import fs from 'node:fs';
import path from 'node:path';

/**
 * AC-32: apps/api depends on the message-service ports only. Swapping the driver means editing
 * `packages/messaging/src/config/messaging.ts`, so nothing under `apps/api/src` may name BullMQ,
 * its Nest binding, ioredis or an adapter path, and `apps/api/package.json` must not list them.
 */
const API_ROOT = path.resolve(__dirname, '../../../..');
const SRC = path.join(API_ROOT, 'src');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });

const FORBIDDEN_MODULES = [/^bullmq(\/|$)/, /^@nestjs\/bullmq(\/|$)/, /^ioredis(\/|$)/, /messaging\/(src\/)?services\/message-service\/adapters(\/|$)/, /messaging\/adapters(\/|$)/];
const IMPORT = /(?:from\s+|import\s*\(\s*|require\(\s*|vi\.mock\(\s*)['"]([^'"]+)['"]/g;

const offenders = () => {
  const found: string[] = [];
  for (const file of walk(SRC)) {
    if (file === __filename) continue;
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(IMPORT)) {
      if (FORBIDDEN_MODULES.some((pattern) => pattern.test(match[1]!))) {
        found.push(`${path.relative(SRC, file)}: ${match[1]}`);
      }
    }
  }
  return found;
};

describe('AC-32: no driver imports in apps/api', () => {
  it('no source or spec imports bullmq, @nestjs/bullmq, ioredis or an adapter path', () => {
    expect(offenders()).toEqual([]);
  });

  it('no source uses the Nest/BullMQ binding vocabulary', () => {
    const banned = /@Processor\(|WorkerHost|@InjectQueue\(|getQueueToken\(|BullModule|GlobalProcessor/;
    const hits = walk(SRC)
      .filter((file) => file !== __filename && !file.endsWith('.spec.ts'))
      .filter((file) => banned.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(SRC, file));
    expect(hits).toEqual([]);
  });

  it('AC-32: no vi.importActual / vi.doMock / await import of a driver module either', () => {
    const LOOSE = /(?:vi\.importActual(?:<[^>]*>)?\(\s*|vi\.doMock\(\s*|vi\.importMock(?:<[^>]*>)?\(\s*)['"]([^'"]+)['"]/g;
    const found: string[] = [];
    for (const file of walk(SRC)) {
      if (file === __filename) continue;
      for (const match of fs.readFileSync(file, 'utf8').matchAll(LOOSE)) {
        if (FORBIDDEN_MODULES.some((pattern) => pattern.test(match[1]!))) found.push(`${path.relative(SRC, file)}: ${match[1]}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('AC-32: no file imports enqueueJob / enqueueJobs (raw Queue helpers) from @repo/messaging/utils', () => {
    const RAW_HELPERS = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]@repo\/messaging\/utils['"]/g;
    const found: string[] = [];
    for (const file of walk(SRC)) {
      if (file === __filename) continue;
      for (const match of fs.readFileSync(file, 'utf8').matchAll(RAW_HELPERS)) {
        const names = match[1]!.split(',').map((name) => name.trim().split(/\s+as\s+/)[0]!.replace(/^type\s+/, ''));
        if (names.some((name) => name === 'enqueueJob' || name === 'enqueueJobs')) found.push(path.relative(SRC, file));
      }
    }
    expect(found).toEqual([]);
  });

  it('AC-32: only main.ts and common/messaging/messaging.module.ts (among non-test files) import @repo/messaging/config/messaging', () => {
    const isTest = (file: string) => /\.(spec|test)\.ts$/.test(file) || /[\\/](__tests__|testing)[\\/]/.test(file);
    const found = walk(SRC)
      .filter((file) => !isTest(file))
      .filter((file) => /from\s+['"]@repo\/messaging\/config\/messaging['"]/.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
      .sort();
    expect(found).toEqual(['common/messaging/messaging.module.ts', 'main.ts']);
  });

  it('apps/api/package.json no longer depends on bullmq, @nestjs/bullmq or ioredis', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(API_ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(names.filter((name) => ['bullmq', '@nestjs/bullmq', 'ioredis'].includes(name))).toEqual([]);
  });
});
