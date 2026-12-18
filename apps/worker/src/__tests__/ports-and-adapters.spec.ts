/**
 * Plan AC-48 and AC-61: the worker runs every queue through the message-service ports and never
 * touches a driver. A source scan, in the style of backend-lib `logging-contract.test.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(__dirname, '..');

const isTest = (file: string) => /[\\/]__tests__[\\/]/.test(file) || /\.(test|spec)\.ts$/.test(file);

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

const rel = (file: string) => path.relative(SRC, file).split(path.sep).join('/');
const sources = walk(SRC).filter((file) => !isTest(file));
const read = (file: string) => fs.readFileSync(file, 'utf8');

/** AC-48: none of these may appear in worker source. */
const BANNED = [
  "from 'bullmq'",
  'from "bullmq"',
  "import('bullmq')",
  "require('bullmq')",
  'deferBullMqJob',
  'BullMq',
  'message-service/adapters',
  'FactoryMessageService',
  'upsertJobScheduler',
];

/** Every `import … from '…message-service'` statement, with what it names. */
const messageServiceImports = (source: string) =>
  [...source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*'@repo\/backend-lib\/services\/message-service'/g)].map((match) => ({
    typeOnly: !!match[1],
    names: match[2]!
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean),
  }));

const ALLOWED_VALUES = new Set(['defineQueue', 'UnrecoverableJobError', 'DeferJobError', 'ConsumerAlreadyRunningError', 'isDeferJobError']);

describe('worker ports and adapters (AC-48, AC-61)', () => {
  it('scans the worker source', () => {
    expect(sources.length).toBeGreaterThan(10);
  });

  it('AC-48: no non-test file mentions a driver, an adapter or the factory', () => {
    const offenders = sources.flatMap((file) => BANNED.filter((pattern) => read(file).includes(pattern)).map((pattern) => `${rel(file)}: ${pattern}`));
    expect(offenders).toEqual([]);
  });

  it('AC-48: the deleted legacy queue files stay deleted', () => {
    for (const file of ['core/queue/job-runner.ts', 'core/queue/workers.ts', 'core/queue/connection.ts', 'core/queue/schedulers.ts']) {
      expect(fs.existsSync(path.join(SRC, file))).toBe(false);
    }
  });

  it('AC-61: imports from services/message-service are types, defineQueue and the errors only', () => {
    const offenders: string[] = [];
    for (const file of sources) {
      const source = read(file);
      if (/from\s*'@repo\/backend-lib\/services\/message-service\//.test(source)) offenders.push(`${rel(file)}: deep import`);
      for (const { typeOnly, names } of messageServiceImports(source)) {
        if (typeOnly) continue;
        for (const name of names) {
          if (name.startsWith('type ')) continue;
          if (!ALLOWED_VALUES.has(name)) offenders.push(`${rel(file)}: ${name}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('AC-48: the ports come only from @repo/backend-lib/config/messaging', () => {
    const users = sources.filter((file) => /\b(jobProducer|jobConsumer|jobScheduler|queueAdmin)\(\)/.test(read(file)));
    expect(users.length).toBeGreaterThan(0);
    for (const file of users) expect(read(file)).toMatch(/from '@repo\/backend-lib\/config\/messaging'/);
  });

  it('AC-61: core/** imports nothing from jobs/ or processors/', () => {
    const offenders = sources
      .filter((file) => rel(file).startsWith('core/'))
      .filter((file) => /from\s*'[^']*\/(jobs|processors)\//.test(read(file)))
      .map(rel);
    expect(offenders).toEqual([]);
  });
});
