import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// Guardrails for the backend-lib split and ops-cli (plans: .claude/work/backend-lib-split/plan.md,
// .claude/work/ops-cli/plan.md). It reads
// manifests and sources from disk; nothing is imported from the packages under test except where
// a runtime surface is the thing being checked.

const ROOT = join(__dirname, '..', '..', '..', '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', 'coverage', '.turbo']);
const SOURCE_EXT = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

const NEW_PACKAGES = ['logging', 'messaging', 'media-compute', 'payments', 'ai'] as const;
const NEW_NAMES = NEW_PACKAGES.map((p) => `@repo/${p}`);

const rel = (file: string) => relative(ROOT, file).split(sep).join('/');
const read = (file: string) => readFileSync(file, 'utf8');
const isTest = (file: string) => /\.(spec|test)\.(ts|tsx)$/.test(file) || file.includes(`${sep}__tests__${sep}`);

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (SOURCE_EXT.test(entry.name)) out.push(full);
  }
  return out;
}

/** Every file (any extension) under `dir`, for "folder is gone" checks: an empty leftover dir counts as gone. */
function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  if (statSync(dir).isFile()) return [dir];
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    SKIP_DIRS.has(e.name) ? [] : e.isDirectory() ? filesUnder(join(dir, e.name)) : [join(dir, e.name)],
  );
}

type Manifest = {
  name: string;
  dir: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const manifests: Manifest[] = ['apps', 'packages'].flatMap((group) =>
  readdirSync(join(ROOT, group), { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(ROOT, group, e.name, 'package.json')))
    .map((e) => ({ ...JSON.parse(read(join(ROOT, group, e.name, 'package.json'))), dir: `${group}/${e.name}` })),
);
const byName = new Map(manifests.map((m) => [m.name, m]));
const manifestOf = (name: string) => {
  const m = byName.get(name);
  if (!m) throw new Error(`no workspace package ${name}`);
  return m;
};
const repoDeps = (m: Manifest, kinds: ('dependencies' | 'devDependencies')[] = ['dependencies', 'devDependencies']) =>
  [...new Set(kinds.flatMap((k) => Object.keys(m[k] ?? {})).filter((d) => d.startsWith('@repo/')))].sort();

// The real import forms only. `Symbol.for('@repo/backend-lib/...')` registry keys are plain strings
// and stay on purpose (AC-13), so a bare string search would report false hits.
const SPECIFIER_RES = [
  /\bfrom\s*['"]([^'"\n]+)['"]/g,
  /(?:^|[;\s])import\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\brequire\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  /\bvi\s*\.\s*(?:mock|doMock|unmock|doUnmock)\s*\(\s*['"]([^'"\n]+)['"]/g,
  /\bimportActual\s*(?:<[^<>]*>)?\s*\(\s*['"]([^'"\n]+)['"]/g,
  // `importOriginal<typeof import('x')>()` is matched by the `import(` form above.
];

function specifiersOf(text: string): string[] {
  const out: string[] = [];
  for (const re of SPECIFIER_RES) {
    for (const m of text.matchAll(re)) out.push(m[1]);
  }
  return out;
}

const repoPackageOf = (spec: string) => /^(@repo\/[^/]+)/.exec(spec)?.[1];

/** `@repo/*` packages imported anywhere under `<dir>/src`. */
function importedRepoPackages(dir: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of walk(join(ROOT, dir, 'src'))) {
    for (const spec of specifiersOf(read(file))) {
      const pkg = repoPackageOf(spec);
      if (!pkg) continue;
      found.set(pkg, [...(found.get(pkg) ?? []), rel(file)]);
    }
  }
  return found;
}

/** First cycle in `graph`, as `a -> b -> a`, or null. */
function findCycle(graph: Map<string, string[]>): string[] | null {
  const state = new Map<string, 'visiting' | 'done'>();
  const stack: string[] = [];
  const visit = (node: string): string[] | null => {
    if (state.get(node) === 'done') return null;
    if (state.get(node) === 'visiting') return [...stack.slice(stack.indexOf(node)), node];
    state.set(node, 'visiting');
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(node, 'done');
    return null;
  };
  for (const node of graph.keys()) {
    const cycle = visit(node);
    if (cycle) return cycle;
  }
  return null;
}

const workspaceGraph = () =>
  new Map(manifests.map((m) => [m.name, repoDeps(m).filter((d) => byName.has(d))]));

describe('package graph (AC-7)', () => {
  it('AC-7: the cycle check reports a cycle with its path (detector sanity)', () => {
    const graph = new Map([
      ['a', ['b']],
      ['b', ['c']],
      ['c', ['a']],
    ]);
    expect(findCycle(graph)).toEqual(['a', 'b', 'c', 'a']);
    expect(findCycle(new Map([['a', ['b']], ['b', []]]))).toBeNull();
  });

  it('AC-7: the four new packages are workspace members', () => {
    for (const name of NEW_NAMES) expect(byName.has(name), name).toBe(true);
  });

  it('AC-7: the @repo/* workspace dependency graph (deps + devDeps of every app and package) is acyclic', () => {
    const cycle = findCycle(workspaceGraph());
    expect(cycle, cycle ? `cycle: ${cycle.join(' -> ')}` : '').toBeNull();
  });

  it.each(NEW_PACKAGES)('AC-7: @repo/%s does not list @repo/backend-lib in package.json', (pkg) => {
    expect(repoDeps(manifestOf(`@repo/${pkg}`))).not.toContain('@repo/backend-lib');
  });

  it.each(NEW_PACKAGES)('AC-7: @repo/%s cannot reach @repo/backend-lib through the manifest graph', (pkg) => {
    const graph = workspaceGraph();
    const seen = new Set<string>();
    const queue = [`@repo/${pkg}`];
    while (queue.length) {
      const n = queue.shift()!;
      if (seen.has(n)) continue;
      seen.add(n);
      queue.push(...(graph.get(n) ?? []));
    }
    expect(seen.has('@repo/backend-lib')).toBe(false);
  });

  const ALLOWED_SRC_IMPORTS: Record<(typeof NEW_PACKAGES)[number], string[]> = {
    logging: ['@repo/common-lib'],
    messaging: ['@repo/common-lib', '@repo/logging'],
    'media-compute': ['@repo/common-lib'],
    payments: ['@repo/common-lib', '@repo/logging'],
    ai: ['@repo/common-lib', '@repo/logging', '@repo/messaging'],
  };

  it.each(NEW_PACKAGES)('AC-7: packages/%s/src imports only its allowed @repo packages (never backend-lib)', (pkg) => {
    const imported = importedRepoPackages(`packages/${pkg}`);
    const offenders = [...imported.entries()]
      .filter(([name]) => !ALLOWED_SRC_IMPORTS[pkg].includes(name))
      .map(([name, files]) => `${name} in ${[...new Set(files)].join(', ')}`);
    expect(offenders).toEqual([]);
  });
});

describe('manifests match imports (AC-8)', () => {
  const CONSUMERS = manifests.filter((m) => existsSync(join(ROOT, m.dir, 'src')));

  it.each(CONSUMERS.map((m) => [m.name, m] as const))(
    'AC-8: %s declares every new package it imports, and imports every new package it declares',
    (_name, m) => {
      const imported = importedRepoPackages(m.dir);
      const declared = repoDeps(m);
      for (const pkg of NEW_NAMES) {
        if (pkg === m.name) continue;
        const isImported = imported.has(pkg);
        const isDeclared = declared.includes(pkg);
        expect(
          isImported === isDeclared,
          `${m.name}: ${pkg} imported=${isImported} (${(imported.get(pkg) ?? []).slice(0, 3).join(', ')}) declared=${isDeclared}`,
        ).toBe(true);
      }
    },
  );

  // The plan's dependency table: workspace prod deps (config/tooling packages left out).
  const TOOLING = new Set(['@repo/typescript-config', '@repo/vitest-config', '@repo/eslint-config', '@repo/jest-config']);
  const TABLE: Record<string, string[]> = {
    '@repo/logging': ['@repo/common-lib'],
    '@repo/messaging': ['@repo/common-lib', '@repo/logging'],
    '@repo/media-compute': ['@repo/common-lib'],
    '@repo/payments': ['@repo/common-lib', '@repo/logging'],
    '@repo/ai': ['@repo/common-lib', '@repo/logging', '@repo/messaging'],
    '@repo/backend-lib': ['@repo/common-lib', '@repo/logging', '@repo/media-compute', '@repo/messaging'],
    '@repo/database': ['@repo/common-lib', '@repo/logging'],
    '@repo/ops': ['@repo/backend-lib', '@repo/common-lib', '@repo/database', '@repo/logging', '@repo/media-compute', '@repo/messaging', '@repo/payments'],
    '@repo/api': ['@repo/ai', '@repo/backend-lib', '@repo/common-lib', '@repo/database', '@repo/logging', '@repo/media-compute', '@repo/messaging', '@repo/payments'],
    '@repo/worker': ['@repo/ai', '@repo/backend-lib', '@repo/common-lib', '@repo/database', '@repo/logging', '@repo/media-compute', '@repo/messaging'],
    '@repo/intelligence': ['@repo/ai', '@repo/backend-lib', '@repo/common-lib', '@repo/database', '@repo/logging'],
    '@repo/web': ['@repo/backend-lib', '@repo/common-lib', '@repo/frontend-lib', '@repo/logging', '@repo/ui'],
  };

  it.each(Object.entries(TABLE))('AC-8: %s workspace prod dependencies match the plan table', (name, expected) => {
    const actual = repoDeps(manifestOf(name), ['dependencies']).filter((d) => !TOOLING.has(d));
    expect(actual).toEqual([...expected].sort());
  });
});

describe('backend-lib manifest (AC-6)', () => {
  const backendLib = manifestOf('@repo/backend-lib');
  const allDeps = { ...backendLib.dependencies, ...backendLib.devDependencies };

  it.each([
    'ioredis',
    'date-fns',
    'sharp',
    'ffmpeg-static',
    'ffprobe-static',
    'fluent-ffmpeg',
    'image-size',
    'stripe',
    '@paypal/paypal-server-sdk',
    '@types/ffprobe-static',
    '@types/fluent-ffmpeg',
  ])('AC-6: backend-lib no longer lists %s', (dep) => {
    expect(Object.keys(allDeps)).not.toContain(dep);
  });

  it('AC-6: backend-lib lists @repo/logging, @repo/messaging, @repo/media-compute and no longer lists bullmq (the driver lives in @repo/messaging)', () => {
    for (const dep of ['@repo/logging', '@repo/messaging', '@repo/media-compute']) {
      expect(Object.keys(backendLib.dependencies ?? {}), dep).toContain(dep);
    }
    expect(Object.keys(backendLib.dependencies ?? {})).not.toContain('bullmq');
  });

  it('AC-6: the moved heavy dependencies now live in their new packages', () => {
    const deps = (name: string) => Object.keys({ ...manifestOf(name).dependencies, ...manifestOf(name).devDependencies });
    expect(deps('@repo/logging')).toEqual(expect.arrayContaining(['ioredis', 'date-fns', 'picocolors']));
    expect(deps('@repo/messaging')).toContain('bullmq');
    expect(deps('@repo/media-compute')).toEqual(
      expect.arrayContaining(['sharp', 'ffmpeg-static', 'ffprobe-static', 'fluent-ffmpeg', 'image-size', '@types/ffprobe-static', '@types/fluent-ffmpeg']),
    );
    expect(deps('@repo/payments')).toEqual(expect.arrayContaining(['stripe', '@paypal/paypal-server-sdk']));
    expect(deps('@repo/ai')).toEqual(expect.arrayContaining(['ai', '@ai-sdk/openai']));
    expect(Object.keys(allDeps)).not.toContain('openai');
    expect(manifestOf('@repo/media-compute').dependencies?.sharp).toBe('0.35.6');
  });

  // tsconfig.json files may carry comments; strip them before parsing.
  const tsconfigPaths = (dir: string): Record<string, unknown> => {
    const raw = read(join(ROOT, dir, 'tsconfig.json')).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    return (JSON.parse(raw).compilerOptions?.paths ?? {}) as Record<string, unknown>;
  };

  it('AC-6: the sharp tsconfig paths entry moved from backend-lib to media-compute', () => {
    expect(Object.keys(tsconfigPaths('packages/backend-lib')).filter((k) => k.includes('sharp'))).toEqual([]);
    expect(Object.keys(tsconfigPaths('packages/media-compute')).some((k) => k.includes('sharp'))).toBe(true);
  });
});

describe('moved files (AC-1 to AC-5)', () => {
  const BL = 'packages/backend-lib/src';

  it.each(NEW_PACKAGES)('AC-1: packages/%s has the scaffolding files copied from backend-lib', (pkg) => {
    for (const f of ['package.json', 'tsconfig.json', 'tsconfig.build.json', 'vitest.config.mts', 'eslint.config.mjs', '.prettierrc.mjs']) {
      expect(existsSync(join(ROOT, 'packages', pkg, f)), `packages/${pkg}/${f}`).toBe(true);
    }
    const m = manifestOf(`@repo/${pkg}`);
    expect(m.dir).toBe(`packages/${pkg}`);
    expect(Object.keys((m as unknown as { scripts: Record<string, string> }).scripts)).toEqual(
      expect.arrayContaining(['build', 'test']),
    );
  });

  const MOVES: Record<string, { pkg: string; paths: string[] }> = {
    'AC-2': {
      pkg: 'logging',
      paths: [
        'config/logging.ts',
        'config/log-process-service.ts',
        'services/log-service',
        'services/log-service/buffers',
        'services/log-service/drivers',
        'services/log-service/helpers',
        'services/log-service/__tests__',
        'utils/monorepo-root.ts',
        ...['logging.entry', 'logging.import', 'logging', 'logging.web-isolation', 'logging-contract', 'log-process-service', 'log-service.factories', 'redis-log.redaction'].map(
          (t) => `config/__tests__/${t}.test.ts`,
        ),
      ],
    },
    'AC-3': {
      pkg: 'messaging',
      paths: [
        'services/message-service',
        'services/message-service/README.md',
        'services/message-service/adapters',
        'services/message-service/__tests__/contract',
        'config/messaging.ts',
        'config/__tests__/messaging.test.ts',
        'utils/job-trace.ts',
        ...['job-trace', 'job-trace.buffer', 'job-trace.redact-update', 'job-trace.round1'].map((t) => `utils/__tests__/${t}.test.ts`),
      ],
    },
    'AC-4': {
      pkg: 'media-compute',
      paths: ['services/compress-service', 'services/media-compute-service', 'utils/temp-dir.ts'],
    },
    'AC-5': {
      pkg: 'payments',
      paths: [
        'services/payment-service/types.ts',
        'services/payment-service/stripe',
        'services/payment-service/stripe/stripe-call-log.ts',
        'services/payment-service/stripe/__tests__/stripe-call-log.test.ts',
        'services/payment-service/paypal',
      ],
    },
  };

  for (const [ac, { pkg, paths }] of Object.entries(MOVES)) {
    it.each(paths)(`${ac}: %s exists under packages/${pkg}/src`, (p) => {
      expect(filesUnder(join(ROOT, 'packages', pkg, 'src', p)).length).toBeGreaterThan(0);
    });
    it.each(paths)(`${ac}: %s is gone from packages/backend-lib/src (no file left)`, (p) => {
      expect(filesUnder(join(ROOT, BL, p)).map(rel)).toEqual([]);
    });
  }

  it('the AI services moved to @repo/ai and nothing AI is left in backend-lib', () => {
    for (const p of ['services/ai-service', 'services/ai-moderation-service', 'services/llm-service', 'services/ai-usage.ts', 'services/__tests__/fake-llm.ts', 'config/llm.ts']) {
      expect(filesUnder(join(ROOT, BL, p)).map(rel), p).toEqual([]);
    }
    for (const p of ['services/ai-seo-service', 'services/ai-moderation-service', 'config/ai.ts']) {
      expect(filesUnder(join(ROOT, 'packages/ai/src', p)).length, p).toBeGreaterThan(0);
    }
    expect(Object.keys(manifestOf('@repo/backend-lib').dependencies ?? {})).not.toContain('@repo/ai');
  });

  it('AC-2: config/critical-alert-sink.ts is new in logging and absent from backend-lib', () => {
    expect(existsSync(join(ROOT, 'packages/logging/src/config/critical-alert-sink.ts'))).toBe(true);
    expect(existsSync(join(ROOT, BL, 'config/critical-alert-sink.ts'))).toBe(false);
  });

  it('AC-5: the whole payment-service folder is gone from backend-lib', () => {
    expect(filesUnder(join(ROOT, BL, 'services/payment-service')).map(rel)).toEqual([]);
  });

  const JOB_TRACE_VALUES = [
    'withJobTrace',
    'readJobTrace',
    'enqueueJob',
    'enqueueJobs',
    'runJobWithLogs',
    'jobLogConfig',
    'jobLogContext',
    'jobTraceId',
    'isFinalAttempt',
    'logPermanentJobFailure',
    'redactJobData',
  ];

  it('AC-3: @repo/messaging/utils (index) exports every public job-trace symbol', async () => {
    const utils = (await import('@repo/messaging/utils')) as Record<string, unknown>;
    for (const name of JOB_TRACE_VALUES) expect(typeof utils[name], name).toBe('function');
    const index = read(join(ROOT, 'packages/messaging/src/utils/index.ts'));
    expect(index).toMatch(/export\s+(?:type\s+)?\{[^}]*\bLogTraceCarrier\b[^}]*\}\s*from\s*['"]\.\/job-trace['"]/);
  });

  it('AC-4: media-compute-service/types.ts declares MediaObjectStore', () => {
    const types = read(join(ROOT, 'packages/media-compute/src/services/media-compute-service/types.ts'));
    expect(types).toMatch(/export\s+interface\s+MediaObjectStore\b/);
  });

  it('AC-4: no file in packages/media-compute/src imports storage-service, @aws-sdk/* or @repo/backend-lib', () => {
    const offenders = walk(join(ROOT, 'packages/media-compute/src')).flatMap((file) =>
      specifiersOf(read(file))
        .filter((s) => /storage-service/.test(s) || s.startsWith('@aws-sdk/') || s.startsWith('@repo/backend-lib'))
        .map((s) => `${rel(file)}: ${s}`),
    );
    expect(offenders).toEqual([]);
  });
});

describe('no moved specifier is used anywhere (AC-9)', () => {
  const BANNED = [
    '@repo/backend-lib/config/logging',
    '@repo/backend-lib/config/log-process-service',
    '@repo/backend-lib/config/messaging',
    '@repo/backend-lib/services/log-service',
    '@repo/backend-lib/services/message-service',
    '@repo/backend-lib/services/payment-service',
    '@repo/backend-lib/services/compress-service',
    '@repo/backend-lib/services/media-compute-service',
    '@repo/backend-lib/utils/job-trace',
    '@repo/backend-lib/utils/temp-dir',
    '@repo/backend-lib/utils/monorepo-root',
    // ops-cli: console moved to @repo/logging, paths to @repo/database (and @repo/ops has its own)
    '@repo/backend-lib/utils/console',
    '@repo/backend-lib/utils/paths',
  ];
  const isBanned = (spec: string) => BANNED.some((b) => spec === b || spec.startsWith(`${b}/`));

  const SCANNED = [
    ...['apps', 'packages'].flatMap((group) =>
      readdirSync(join(ROOT, group), { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .flatMap((e) => walk(join(ROOT, group, e.name, 'src'))),
    ),
    ...['next.config.ts', 'next.config.mjs', 'next.config.js'].map((f) => join(ROOT, 'apps/web', f)).filter(existsSync),
  ].filter((f) => f !== __filename);

  it('AC-9: the scan covers the apps, the packages and the web next config', () => {
    const files = SCANNED.map(rel);
    for (const prefix of ['apps/api/src/', 'apps/worker/src/', 'apps/web/src/', 'apps/intelligence/src/', 'packages/database/src/', 'packages/ops/src/', 'packages/logging/src/']) {
      expect(files.some((f) => f.startsWith(prefix)), prefix).toBe(true);
    }
    expect(files).toContain('apps/web/next.config.ts');
  });

  it('AC-9: the specifier extractor sees every import form (extractor sanity)', () => {
    const sample = [
      `import { a } from '@repo/backend-lib/config/logging';`,
      `import '@repo/backend-lib/utils/temp-dir';`,
      `const m = await import('@repo/backend-lib/config/messaging');`,
      `const r = require('@repo/backend-lib/utils/monorepo-root');`,
      `vi.mock('@repo/backend-lib/services/log-service', () => ({}));`,
      `await vi.importActual<typeof import('x')>('@repo/backend-lib/utils/job-trace');`,
      `vi.mock('y', async (importOriginal) => ({ ...(await importOriginal<typeof import('@repo/backend-lib/services/payment-service/stripe')>()) }));`,
      `const KEY = Symbol.for('@repo/backend-lib/logBuffer');`,
    ].join('\n');
    const specs = specifiersOf(sample);
    expect(specs.filter(isBanned).sort()).toEqual(
      [
        '@repo/backend-lib/config/logging',
        '@repo/backend-lib/utils/temp-dir',
        '@repo/backend-lib/config/messaging',
        '@repo/backend-lib/utils/monorepo-root',
        '@repo/backend-lib/services/log-service',
        '@repo/backend-lib/utils/job-trace',
        '@repo/backend-lib/services/payment-service/stripe',
      ].sort(),
    );
    expect(specs).not.toContain('@repo/backend-lib/logBuffer');
  });

  it('AC-9: no file imports, mocks or dynamically imports a moved @repo/backend-lib specifier', () => {
    const offenders = SCANNED.flatMap((file) =>
      specifiersOf(read(file))
        .filter(isBanned)
        .map((s) => `${rel(file)}: ${s}`),
    );
    expect(offenders).toEqual([]);
  });

  const JOB_TRACE_SYMBOLS = [
    'withJobTrace',
    'readJobTrace',
    'enqueueJob',
    'enqueueJobs',
    'runJobWithLogs',
    'jobLogConfig',
    'jobLogContext',
    'jobTraceId',
    'isFinalAttempt',
    'logPermanentJobFailure',
    'redactJobData',
    'LogTraceCarrier',
  ];
  const JOB_TRACE_RE = new RegExp(`\\b(${JOB_TRACE_SYMBOLS.join('|')})\\b`);

  it('AC-9: packages/backend-lib/src/utils/index.ts exports no job-trace symbol', () => {
    const index = read(join(ROOT, 'packages/backend-lib/src/utils/index.ts'));
    const exported = [...index.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}/g)].flatMap((m) =>
      m[1].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()!.replace(/^type\s+/, '')).filter(Boolean),
    );
    expect(exported.filter((n) => JOB_TRACE_SYMBOLS.includes(n))).toEqual([]);
    expect(index).not.toMatch(/export\s+\*\s+from\s+['"]\.\/job-trace['"]/);
    expect(existsSync(join(ROOT, 'packages/backend-lib/src/utils/job-trace.ts'))).toBe(false);
  });

  it('AC-9: no consumer imports a job-trace symbol from @repo/backend-lib/utils', () => {
    const offenders: string[] = [];
    for (const file of SCANNED) {
      const text = read(file);
      for (const m of text.matchAll(/(?:import|export)\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"]@repo\/backend-lib\/utils['"]/g)) {
        const hit = JOB_TRACE_RE.exec(m[1]);
        if (hit) offenders.push(`${rel(file)}: ${hit[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  /** The factory body of each `vi.mock('<spec>', ...)` call, brace-balanced from the call's `(`. */
  function mockFactories(text: string, spec: string): string[] {
    const bodies: string[] = [];
    const re = new RegExp(`vi\\s*\\.\\s*(?:mock|doMock)\\s*\\(\\s*['"]${spec.replace(/[/.]/g, '\\$&')}['"]`, 'g');
    for (const m of text.matchAll(re)) {
      let depth = 0;
      let i = m.index! + m[0].indexOf('(');
      const start = i;
      for (; i < text.length; i++) {
        if (text[i] === '(') depth++;
        else if (text[i] === ')' && --depth === 0) break;
      }
      bodies.push(text.slice(start, i + 1));
    }
    return bodies;
  }

  it('AC-9: no vi.mock("@repo/backend-lib/utils") factory stubs a job-trace symbol', () => {
    const offenders: string[] = [];
    for (const file of SCANNED) {
      for (const body of mockFactories(read(file), '@repo/backend-lib/utils')) {
        const hit = JOB_TRACE_RE.exec(body);
        if (hit) offenders.push(`${rel(file)}: ${hit[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('critical-alert sink is installed by every entrypoint (AC-11)', () => {
  const ENTRYPOINTS = [
    'apps/api/src/main.ts',
    'apps/worker/src/main.ts',
    'apps/intelligence/src/main.ts',
    'packages/ops/src/bin/cli.ts',
    'apps/web/src/lib/logging/logger.ts',
  ];
  // ops-cli D5: dbcli sets its service but cannot install the mail without importing backend-lib,
  // which @repo/database must not depend on. It logs nothing at `critical`.
  const SINK_EXEMPT = ['packages/database/src/bin/cli.ts'];
  const allSource = ['apps', 'packages']
    .flatMap((group) =>
      readdirSync(join(ROOT, group), { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .flatMap((e) => walk(join(ROOT, group, e.name, 'src'))),
    )
    .filter((f) => !isTest(f));

  it('AC-11: the non-test callers of setLogProcessService( are exactly the five entrypoints plus the exempt dbcli', () => {
    const callers = allSource
      .filter((f) => /(^|[^\w.])setLogProcessService\s*\(\s*['"`]/m.test(read(f)))
      .map(rel)
      .sort();
    expect(callers).toEqual([...ENTRYPOINTS, ...SINK_EXEMPT].sort());
  });

  it.each(SINK_EXEMPT)('AC-11: %s (exempt) neither imports @repo/backend-lib nor installs the mail', (file) => {
    const text = read(join(ROOT, file));
    expect(specifiersOf(text).filter((s) => s.startsWith('@repo/backend-lib'))).toEqual([]);
    expect(text).not.toMatch(/^installCriticalAlertMail\s*\(/m);
  });

  it.each(ENTRYPOINTS)('AC-11: %s calls installCriticalAlertMail() at module load, after setLogProcessService(...)', (file) => {
    const lines = read(join(ROOT, file)).split(/\r?\n/);
    const setAt = lines.findIndex((l) => /^setLogProcessService\s*\(/.test(l));
    const installAt = lines.findIndex((l) => /^installCriticalAlertMail\s*\(\s*\)\s*;?\s*$/.test(l));
    // Column 0 means top level of the module: it runs on import, not inside a function.
    expect(setAt, 'setLogProcessService( at module top level').toBeGreaterThanOrEqual(0);
    expect(installAt, 'installCriticalAlertMail() at module top level').toBeGreaterThan(setAt);
    const text = lines.join('\n');
    expect(text).toMatch(
      /import\s*\{[^}]*\binstallCriticalAlertMail\b[^}]*\}\s*from\s*['"]@repo\/backend-lib\/utils\/critical-alert-mail['"]/,
    );
  });
});

describe('Symbol.for registry keys are unchanged (AC-13)', () => {
  const nonTestSource = ['apps', 'packages']
    .flatMap((group) =>
      readdirSync(join(ROOT, group), { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .flatMap((e) => walk(join(ROOT, group, e.name, 'src'))),
    )
    .filter((f) => !isTest(f));

  it.each([
    ['@repo/backend-lib/logBuffer', 'packages/logging/src/config/logging.ts'],
    ['@repo/backend-lib/logProcessService', 'packages/logging/src/config/log-process-service.ts'],
    ['@repo/backend-lib/messaging', 'packages/messaging/src/config/messaging.ts'],
  ])('AC-13: Symbol.for(%j) is declared once, in %s', (key, expectedFile) => {
    const re = new RegExp(`Symbol\\.for\\(\\s*['"]${key.replace(/[/.]/g, '\\$&')}['"]\\s*\\)`, 'g');
    const hits = nonTestSource.flatMap((f) => [...read(f).matchAll(re)].map(() => rel(f)));
    expect(hits).toEqual([expectedFile]);
  });
});

describe('@repo/database is db-only (ops-cli)', () => {
  const database = manifestOf('@repo/database');
  const DB_BANNED = ['@repo/backend-lib', '@repo/payments', '@repo/media-compute', '@repo/messaging'];

  it('AC-5: @repo/database lists exactly @repo/common-lib and @repo/logging among its @repo prod dependencies', () => {
    expect(repoDeps(database, ['dependencies'])).toEqual(['@repo/common-lib', '@repo/logging']);
  });

  it('AC-5: @repo/database lists no heavy or ops-only dependency (deps or devDeps)', () => {
    const all = Object.keys({ ...database.dependencies, ...database.devDependencies });
    for (const dep of [...DB_BANNED, '@faker-js/faker', 'stripe', 'sharp', 'bullmq']) expect(all, dep).not.toContain(dep);
  });

  it('AC-5: the transitive @repo prod closure of @repo/database is database, common-lib and logging', () => {
    const seen = new Set<string>();
    const queue = ['@repo/database'];
    while (queue.length) {
      const n = queue.shift()!;
      if (seen.has(n)) continue;
      seen.add(n);
      queue.push(...repoDeps(manifestOf(n), ['dependencies']).filter((d) => byName.has(d)));
    }
    expect([...seen].sort()).toEqual(['@repo/common-lib', '@repo/database', '@repo/logging']);
  });

  it('AC-5: no file under packages/database/src (tests included) imports, mocks or dynamically imports a banned @repo package', () => {
    const imported = importedRepoPackages('packages/database');
    // `@repo/database` itself appears in gen-repo.test.ts (generated repository imports)
    const allowed = new Set(['@repo/common-lib', '@repo/logging', '@repo/database']);
    const offenders = [...imported.entries()]
      .filter(([name]) => !allowed.has(name))
      .map(([name, files]) => `${name} in ${[...new Set(files)].join(', ')}`);
    expect(offenders).toEqual([]);
    for (const pkg of DB_BANNED) expect(imported.has(pkg), pkg).toBe(false);
  });

  it('AC-1: no workspace package depends on @repo/ops (it is a leaf)', () => {
    expect(manifests.filter((m) => repoDeps(m).includes('@repo/ops')).map((m) => m.name)).toEqual([]);
  });
});

describe('prod images install and ship the new packages (AC-14)', () => {
  /** Transitive `@repo/*` prod-dependency closure of `name` (what the runner needs at runtime). */
  function prodClosure(name: string): string[] {
    const seen = new Set<string>();
    const queue = [name];
    while (queue.length) {
      const n = queue.shift()!;
      if (seen.has(n)) continue;
      seen.add(n);
      queue.push(...repoDeps(manifestOf(n), ['dependencies']).filter((d) => byName.has(d)));
    }
    return [...seen];
  }

  const DOCKERFILES: [string, string][] = [
    ['apps/api/Dockerfile', '@repo/api'],
    ['apps/worker/Dockerfile', '@repo/worker'],
    ['packages/ops/Dockerfile', '@repo/ops'],
  ];
  const runnerOf = (dockerfile: string) => {
    const docker = read(join(ROOT, dockerfile));
    const runner = docker.slice(docker.search(/^FROM\s+\S+\s+AS\s+runner/im));
    expect(runner.length).toBeLessThan(docker.length);
    return runner;
  };

  it.each(DOCKERFILES)('AC-14: the %s runner copies no packages/* or apps/* manifest outside the %s closure', (dockerfile, app) => {
    const required = new Set(prodClosure(app).map((n) => manifestOf(n).dir));
    const copied = [...runnerOf(dockerfile).matchAll(/\/workspace\/((?:apps|packages)\/[^/\s]+)\/package\.json\b/g)].map((m) => m[1]);
    expect(copied.length).toBeGreaterThan(0);
    expect(copied.filter((dir) => !required.has(dir))).toEqual([]);
  });

  it.each(DOCKERFILES)('AC-14: %s copies manifests before the prod install and dist after it, for every runtime @repo package of %s', (dockerfile, app) => {
    const runner = runnerOf(dockerfile);
    const installAt = runner.search(/pnpm install --frozen-lockfile --prod\b/);
    expect(installAt).toBeGreaterThan(0);

    const required = prodClosure(app).map((n) => manifestOf(n).dir);
    for (const dir of required) {
      const manifestCopy = runner.indexOf(`/workspace/${dir}/package.json ./${dir}/package.json`);
      const distCopy = runner.indexOf(`/workspace/${dir}/dist ./${dir}/dist`);
      expect(manifestCopy, `${dir}/package.json COPY`).toBeGreaterThan(-1);
      expect(manifestCopy, `${dir}/package.json COPY before install`).toBeLessThan(installAt);
      expect(distCopy, `${dir}/dist COPY`).toBeGreaterThan(installAt);
    }
  });
});

// ops-cli test-writer additions (plan AC-5, AC-7, AC-8, AC-9): written from the plan, not the build.
describe('ops-cli: moved files and the @repo/database surface ops may use (AC-7, AC-8)', () => {
  const DB = 'packages/database/src';
  const OPS = 'packages/ops/src';
  const MOVED = [
    'lib/scripts/backup.ts',
    'lib/scripts/restore.ts',
    'lib/scripts/clean-s3.ts',
    'lib/scripts/clean-stripe.ts',
    'lib/scripts/create-stripe-customers.ts',
    'lib/scripts/fix-image-keys.ts',
    'lib/scripts/requeue-user-seo.ts',
    'lib/scripts/generate-user-thumbnails.ts',
    'lib/scripts/generate-media-thumbnail.ts',
    'lib/scripts/seed.ts',
    'lib/scripts/create-seed.ts',
    'lib/scripts/utils/seed_template.ts',
    'seeds/main.ts',
  ];

  it.each(MOVED)('AC-7: %s is gone from packages/database/src and exists under packages/ops/src', (p) => {
    expect(existsSync(join(ROOT, DB, p)), `${DB}/${p}`).toBe(false);
    expect(existsSync(join(ROOT, OPS, p)), `${OPS}/${p}`).toBe(true);
  });

  it('AC-7: packages/database/src/seeds holds no file, and dbcli-audit.context.test.ts moved to ops as opscli-audit.context.test.ts', () => {
    expect(filesUnder(join(ROOT, DB, 'seeds'))).toEqual([]);
    expect(existsSync(join(ROOT, DB, 'bin/__tests__/dbcli-audit.context.test.ts'))).toBe(false);
    expect(existsSync(join(ROOT, OPS, 'bin/__tests__/opscli-audit.context.test.ts'))).toBe(true);
  });

  it('AC-7: packages/ops/src reaches @repo/database only through ".", "/facades", "/repositories/*" and "/cli" (no relative or dist path)', () => {
    const ALLOWED = /^@repo\/database(\/facades|\/cli|\/repositories\/[^/]+)?$/;
    const offenders: string[] = [];
    for (const file of walk(join(ROOT, OPS))) {
      for (const spec of specifiersOf(read(file))) {
        if (spec.startsWith('@repo/database') && !ALLOWED.test(spec)) offenders.push(`${rel(file)}: ${spec}`);
        if (/(^|\/)packages\/database\b|(\.\.\/)+database\//.test(spec)) offenders.push(`${rel(file)}: ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('AC-8: backend-lib utils/console.ts, utils/paths.ts and its test are gone; their new homes exist', () => {
    for (const gone of ['src/utils/console.ts', 'src/utils/paths.ts', 'src/utils/__tests__/paths.test.ts']) {
      expect(existsSync(join(ROOT, 'packages/backend-lib', gone)), gone).toBe(false);
    }
    for (const home of ['packages/logging/src/utils/console.ts', 'packages/database/src/lib/paths.ts', 'packages/ops/src/paths.ts']) {
      expect(existsSync(join(ROOT, home)), home).toBe(true);
    }
  });

  it('AC-8: backend-lib lists picocolors only if something left in it imports it', () => {
    const bl = manifestOf('@repo/backend-lib');
    const listed = 'picocolors' in { ...bl.dependencies, ...bl.devDependencies };
    const imported = walk(join(ROOT, 'packages/backend-lib/src')).some((f) => specifiersOf(read(f)).includes('picocolors'));
    expect(listed).toBe(imported);
  });
});

describe('ops-cli: opscli installs the sink on the very next line (AC-9)', () => {
  it("AC-9: packages/ops/src/bin/cli.ts has setLogProcessService('opscli'); immediately followed by installCriticalAlertMail(); at top level", () => {
    const lines = read(join(ROOT, 'packages/ops/src/bin/cli.ts')).split(/\r?\n/);
    const at = lines.findIndex((l) => /^setLogProcessService\('opscli'\);\s*$/.test(l));
    expect(at).toBeGreaterThanOrEqual(0);
    expect(lines[at + 1]).toMatch(/^installCriticalAlertMail\(\);\s*$/);
  });
});
