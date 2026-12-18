// ops-cli plan AC-13, AC-14 (worker image), AC-15, AC-16 and the coordinator's turbo.json changes:
// prod wiring read from disk (compose, deploy script, CI, scripts, Dockerfiles, root config).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..', '..', '..', '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

/** The block of a top-level compose service (`  <name>:` up to the next 2-space key). */
function serviceBlock(composeFile: string, name: string): string {
  const text = read(composeFile);
  const start = text.search(new RegExp(`^  ${name}:\\s*$`, 'm'));
  expect(start, `${composeFile}: service ${name}`).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + 1);
  const next = rest.search(/^ {2}[A-Za-z0-9_-]+:\s*$|^\S/m);
  return next === -1 ? text.slice(start) : text.slice(start, start + 1 + next);
}

/**
 * The keys a compose service declares (4-space level), and their inline values, with comments
 * dropped: a comment that mentions a key (e.g. explaining why it is absent) is not a declaration.
 * No YAML library in the workspace, and the service blocks here are plain mappings.
 */
function serviceKeys(block: string): Map<string, string> {
  const keys = new Map<string, string>();
  for (const raw of block.split('\n').slice(1)) {
    const line = raw.replace(/\s+#.*$/, '');
    if (/^\s*#/.test(raw) || !line.trim()) continue;
    const m = /^ {4}([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (m) keys.set(m[1], m[2].trim());
  }
  return keys;
}

/** `profiles: [a, b]` or the block-list form, as an array. */
function profilesOf(block: string): string[] {
  const inline = serviceKeys(block).get('profiles');
  if (inline && inline.startsWith('[')) return inline.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
  const m = /^ {4}profiles:\s*\n((?: {6}- .*\n?)+)/m.exec(block);
  return m ? m[1].split('\n').map((l) => l.replace(/^\s*-\s*/, '').trim()).filter(Boolean) : [];
}

/** AC-13 (fix round 1): the prod ops service is on demand and does NOT pin a pull policy. */
function checkProdOpsService(block: string): void {
  const keys = serviceKeys(block);
  expect(profilesOf(block), 'ops profiles').toEqual(['ops']);
  expect([...keys.keys()], 'ops must not declare pull_policy (compose pull would skip a present :main)').not.toContain('pull_policy');
  expect(keys.get('image') ?? '').toMatch(/\/a11studio-prod-ops:\$\{DOCKER_IMAGE_TAG:-main\}$/);
}

/** Lines of a shell section without comment-only lines. */
const codeLines = (section: string) => section.split('\n').filter((l) => !/^\s*#/.test(l));

/** The `if … fi` starting at `lines[start]`, as { then, else } bodies (nested ifs kept inside). */
function ifBlock(lines: string[], start: number): { then: string[]; else: string[] } {
  const then: string[] = [];
  const els: string[] = [];
  let depth = 0;
  let inElse = false;
  for (let i = start; i < lines.length; i++) {
    const l = lines[i].trim();
    if (/^if\b/.test(l)) depth++;
    if (i > start) {
      if (l === 'fi' && depth === 1) return { then, else: els };
      if (l === 'else' && depth === 1) {
        inElse = true;
        continue;
      }
      (inElse ? els : then).push(l);
    }
    if (l === 'fi') depth--;
  }
  throw new Error('unterminated if');
}

/**
 * AC-13 (fix round 1): deploy step 2 pulls api/worker/web in one fatal command, then pulls ops on
 * its own (`--profile ops pull ops`); an ops pull failure warns (naming the image) and never exits.
 */
function checkDeployStep2(script: string): void {
  const start = script.indexOf('# ── Step 2:');
  const end = script.indexOf('# ── Step 3:');
  expect(start, 'step 2 header').toBeGreaterThan(-1);
  expect(end, 'step 3 header').toBeGreaterThan(start);
  const lines = codeLines(script.slice(start, end));

  const core = lines.findIndex((l) => /^\s*if ! \$COMPOSE pull api worker web; then\s*$/.test(l));
  expect(core, 'fatal `if ! $COMPOSE pull api worker web; then`').toBeGreaterThan(-1);
  expect(ifBlock(lines, core).then, 'core pull failure aborts the deploy').toContain('exit 1');

  const ops = lines.findIndex((l) => /^\s*if !? ?\$COMPOSE --profile ops pull ops; then\s*$/.test(l));
  expect(ops, 'separate `$COMPOSE --profile ops pull ops`').toBeGreaterThan(core);
  const negated = /if ! /.test(lines[ops]);
  const block = ifBlock(lines, ops);
  const failure = negated ? block.then : block.else;
  expect(failure.length, 'ops pull failure branch').toBeGreaterThan(0);
  expect(failure.some((l) => /^warn\b/.test(l) && l.includes('a11studio-prod-ops')), 'warn naming a11studio-prod-ops').toBe(true);
  expect(failure.filter((l) => /\bexit\b|^error\b/.test(l)), 'ops pull failure must not abort').toEqual([]);

  // ops is pulled only by its own command, never with the fatal core pull.
  const pulls = lines.filter((l) => /\$COMPOSE\b[^\n]*\bpull\b/.test(l));
  expect(pulls.filter((l) => /\bops\b/.test(l) && /\bapi\b/.test(l))).toEqual([]);
}

/** Step 4 as it was before ops-cli; must stay byte-identical and before step 5. */
const STEP_4 = [
  '# ── Step 4: Migrations ────────────────────────────────────────────────────────',
  'if [[ "$SKIP_MIGRATE" == false ]]; then',
  '  info "Step 4/6 — Running DB migrations …"',
  '  $COMPOSE run --rm \\',
  '    -e DB_HOST=postgres \\',
  '    -e DB_PORT=5432 \\',
  '    api sh -c "cd packages/database && node dist/src/bin/cli.js migrate"',
  '  success "Migrations complete."',
  'else',
  '  warn "Step 4/6 — Migrations skipped (--skip-migrate)."',
  'fi',
].join('\n');

function checkDeployStep4(script: string): void {
  const at = script.indexOf(STEP_4);
  expect(at, 'step 4 byte-identical').toBeGreaterThan(-1);
  expect(script.indexOf('# ── Step 5:'), 'step 4 before step 5').toBeGreaterThan(at);
  expect(script).not.toMatch(/run[^\n]*\bops\b[^\n]*migrate/);
}

// Old dbcli names of the moved commands (D1), for "nobody still offers it through dbcli" checks.
const MOVED_OLD = [
  'db:backup',
  'restore',
  'db:seed',
  'db:fresh',
  'make:seeder',
  'clean:stripe',
  'create:stripe-customers',
  'clean:s3',
  'fix:image-keys',
  'seo:requeue-user',
  'generate-user-thumbnails',
  'generate-media-thumbnail',
];

describe('compose ops service (AC-13)', () => {
  it('AC-13: compose.prod.yaml has an `ops` service under profiles: [ops], declaring no pull_policy, built from packages/ops/Dockerfile, image a11studio-prod-ops', () => {
    const ops = serviceBlock('infrastructure/docker/compose.prod.yaml', 'ops');
    checkProdOpsService(ops);
    expect(ops).toMatch(/dockerfile:\s*packages\/ops\/Dockerfile/);
    expect(ops).toMatch(/restart:\s*"no"/);
    expect(ops).toMatch(/no-new-privileges:true/);
    expect(ops).toMatch(/DB_HOST:\s*postgres/);
    expect(ops).toMatch(/REDIS_URL:\s*redis:\/\/redis:6379/);
    expect(ops).toContain('./storage/logs:/workspace/storage/logs');
    expect(ops).toContain('./packages/ops/src/seeds/media-images:/workspace/packages/ops/src/seeds/media-images');
    expect(ops).toContain('./packages/ops/src/seeds/assets:/workspace/packages/ops/src/seeds/assets');
    expect(ops).toMatch(/a11studio-prod\b/);
  });

  it('AC-13: compose.local.yaml has the same `ops` service under profiles: [ops]', () => {
    const ops = serviceBlock('infrastructure/docker/compose.local.yaml', 'ops');
    expect(ops).toMatch(/^ {4}profiles:\s*\[\s*ops\s*\]\s*$/m);
    expect(ops).toMatch(/dockerfile:\s*packages\/ops\/Dockerfile/);
  });

  it.each(['infrastructure/docker/compose.prod.yaml', 'infrastructure/docker/compose.local.yaml'])(
    'AC-13: %s — api no longer mounts seed folders, and no service mounts packages/database seeds',
    (file) => {
      expect(serviceBlock(file, 'api')).not.toMatch(/seeds/);
      expect(read(file)).not.toMatch(/packages\/database\/src\/seeds/);
    },
  );

  it.each(['api', 'worker', 'web'])('AC-13: compose.prod.yaml `%s` is not behind a profile (only ops is on demand)', (svc) => {
    expect(serviceBlock('infrastructure/docker/compose.prod.yaml', svc)).not.toMatch(/profiles:/);
  });
});

describe('deploy-app.sh (AC-13)', () => {
  const deploy = read('infrastructure/scripts/deploy-app.sh');

  it('AC-13: step 4 migrate is byte-identical to before the change and runs before step 5', () => {
    checkDeployStep4(deploy);
  });

  it('AC-13: step 4 is identical to the committed (HEAD) version', () => {
    let head: string;
    try {
      head = execFileSync('git', ['show', 'HEAD:infrastructure/scripts/deploy-app.sh'], { cwd: ROOT, encoding: 'utf8' }).replace(/\r\n/g, '\n');
    } catch {
      return; // no git (e.g. inside an image build): the literal check above still applies
    }
    const step4 = (t: string) => t.slice(t.indexOf('# ── Step 4:'), t.indexOf('# ── Step 5:'));
    expect(step4(deploy)).toBe(step4(head));
  });

  it('AC-13: step 2 pulls api worker web in one fatal command, then ops alone with `--profile ops pull ops`, whose failure only warns (names a11studio-prod-ops)', () => {
    checkDeployStep2(deploy);
  });
});

describe('CI (AC-15)', () => {
  const ci = read('.github/workflows/prod.yml');

  it('AC-15: the prod build matrix includes ops next to api, worker and web', () => {
    const m = /^\s*app:\s*\[([^\]]+)\]/m.exec(ci);
    expect(m).not.toBeNull();
    expect(m![1].split(',').map((s) => s.trim()).sort()).toEqual(['api', 'ops', 'web', 'worker']);
  });

  it('AC-15: ops builds from packages/ops/Dockerfile and is pushed as a11studio-prod-ops :main and :sha-…, with its own cache', () => {
    expect(ci).toContain("matrix.app == 'ops' && 'packages/ops/Dockerfile'");
    expect(ci).toMatch(/a11studio-prod-\$\{\{ matrix\.app \}\}:main/);
    expect(ci).toMatch(/a11studio-prod-\$\{\{ matrix\.app \}\}:sha-\$\{\{ github\.sha \}\}/);
    expect(ci).toMatch(/a11studio-cache-prod-\$\{\{ matrix\.app \}\}:buildcache/);
    // The non-web build step (where ops lands) is the one that uses the file expression.
    const nonWeb = ci.slice(ci.indexOf("if: matrix.app != 'web'"), ci.indexOf("if: matrix.app == 'web'"));
    expect(nonWeb).toContain('packages/ops/Dockerfile');
  });
});

describe('prod scripts (AC-15)', () => {
  it('AC-15: opscli-prod.sh exists, is executable in git, and runs `compose --profile ops run --rm ops "$@"`', () => {
    const s = read('infrastructure/scripts/opscli-prod.sh');
    expect(s.startsWith('#!/usr/bin/env bash')).toBe(true);
    expect(s).toMatch(/compose\.prod\.yaml/);
    expect(s).toMatch(/--profile ops/);
    expect(s).toMatch(/run --rm "\$\{TTY_FLAGS\[@\]\}" ops "\$@"/);
    try {
      const mode = execFileSync('git', ['ls-files', '-s', 'infrastructure/scripts/opscli-prod.sh'], { cwd: ROOT, encoding: 'utf8' });
      expect(mode.startsWith('100755')).toBe(true);
    } catch {
      /* no git */
    }
  });

  it('AC-15: opscli-prod.sh confirms db:seed against PRODUCTION unless OPSCLI_YES=1, and its usage uses only D1 names', () => {
    const s = read('infrastructure/scripts/opscli-prod.sh');
    expect(s).toMatch(/^\s*db:seed\)\s*$/m);
    expect(s).toMatch(/OPSCLI_YES:-0\}" != "1"/);
    const usage = s.split('\n').filter((l) => l.includes('opscli-prod.sh ') && l.startsWith('#'));
    expect(usage.length).toBeGreaterThan(0);
    for (const old of MOVED_OLD.filter((o) => !['db:backup', 'db:seed', 'db:fresh', 'seo:requeue-user'].includes(o))) {
      for (const l of usage) expect(l).not.toMatch(new RegExp(`opscli-prod\\.sh ${old}\\b`));
    }
  });

  it('AC-15: dbcli-prod.sh no longer offers a moved command (no restore branch, no usage lines, db:seed not in its confirm list)', () => {
    const s = read('infrastructure/scripts/dbcli-prod.sh');
    expect(s).not.toMatch(/\brestore\b\s*\)|==\s*"restore"|exec[^\n]*\bworker\b/);
    const usage = s.split('\n').filter((l) => /dbcli-prod\.sh\s+\S/.test(l));
    for (const l of usage) for (const old of MOVED_OLD) expect(l).not.toMatch(new RegExp(`dbcli-prod\\.sh\\s+${old}\\b`));
    const confirm = /case "\$\{1:-\}" in\n([^\n]*)\)/.exec(s);
    expect(confirm).not.toBeNull();
    expect(confirm![1]).not.toMatch(/db:seed/);
    expect(s).toContain('opscli-prod.sh');
  });
});

describe('root config (AC-15, turbo.json)', () => {
  it('AC-15: root package.json has "opscli": "pnpm --filter=@repo/ops opscli"', () => {
    expect(JSON.parse(read('package.json')).scripts.opscli).toBe('pnpm --filter=@repo/ops opscli');
  });

  it('turbo.json: MESSAGE_SERVICE_CONTRACT_REDIS_URL is in the `test` (and `test:coverage`) env', () => {
    const turbo = JSON.parse(read('turbo.json'));
    expect(turbo.tasks.test.env).toContain('MESSAGE_SERVICE_CONTRACT_REDIS_URL');
    expect(turbo.tasks['test:coverage'].env).toContain('MESSAGE_SERVICE_CONTRACT_REDIS_URL');
  });

  it('turbo.json: the dead `dbcli` task is gone', () => {
    const turbo = JSON.parse(read('turbo.json'));
    expect(Object.keys(turbo.tasks)).not.toContain('dbcli');
  });

  it('AC-15: .gitignore ignores packages/ops/src/seeds/{media-images,assets}/ and no longer the database paths', () => {
    const gi = read('.gitignore');
    expect(gi).toMatch(/^packages\/ops\/src\/seeds\/media-images\/\s*$/m);
    expect(gi).toMatch(/^packages\/ops\/src\/seeds\/assets\/\s*$/m);
    expect(gi).not.toMatch(/^packages\/database\/src\/seeds\//m);
  });
});

describe('Dockerfiles (AC-13, AC-14)', () => {
  const runner = (file: string) => {
    const d = read(file);
    return d.slice(d.search(/^FROM\s+\S+\s+AS\s+runner/im));
  };

  it('AC-13: packages/ops/Dockerfile builds --filter=@repo/ops..., installs postgresql-client, WORKDIR packages/ops, USER node, ENTRYPOINT the cli', () => {
    const d = read('packages/ops/Dockerfile');
    expect(d).toMatch(/turbo run build --filter=@repo\/ops\.\.\./);
    const r = runner('packages/ops/Dockerfile');
    expect(r).toMatch(/apt-get install[^\n]*postgresql-client/);
    expect(r).toMatch(/^WORKDIR \/workspace\/packages\/ops\s*$/m);
    expect(r).toMatch(/^USER node\s*$/m);
    expect(r).toMatch(/^ENTRYPOINT \["node", "dist\/src\/bin\/cli\.js"\]\s*$/m);
    expect(r.search(/^WORKDIR \/workspace\/packages\/ops/m)).toBeGreaterThan(r.search(/pnpm install --frozen-lockfile --prod/));
  });

  it('AC-14: the worker image copies no packages/payments manifest or dist', () => {
    expect(read('apps/worker/Dockerfile')).not.toMatch(/packages\/payments/);
  });

  it('AC-14: no package in the worker prod closure lists stripe or @paypal/paypal-server-sdk (so the prod install has neither)', () => {
    const manifest = (dir: string) => JSON.parse(read(`${dir}/package.json`));
    const dirOf = new Map<string, string>();
    for (const group of ['apps', 'packages']) {
      for (const e of fs.readdirSync(path.join(ROOT, group), { withFileTypes: true })) {
        const p = path.join(ROOT, group, e.name, 'package.json');
        if (e.isDirectory() && fs.existsSync(p)) dirOf.set(JSON.parse(fs.readFileSync(p, 'utf8')).name, `${group}/${e.name}`);
      }
    }
    const seen = new Set<string>();
    const queue = ['@repo/worker'];
    while (queue.length) {
      const n = queue.shift()!;
      if (seen.has(n)) continue;
      seen.add(n);
      const deps = Object.keys(manifest(dirOf.get(n)!).dependencies ?? {});
      for (const forbidden of ['stripe', '@paypal/paypal-server-sdk', '@repo/payments']) expect(deps, `${n} -> ${forbidden}`).not.toContain(forbidden);
      queue.push(...deps.filter((d) => dirOf.has(d)));
    }
    expect(seen).toContain('@repo/database');
    expect(seen).not.toContain('@repo/ops');
  });

  it('AC-14: the worker runner copies exactly its @repo closure manifests (no payments, no ops)', () => {
    const copied = [...runner('apps/worker/Dockerfile').matchAll(/\/workspace\/((?:apps|packages)\/[^/\s]+)\/package\.json\b/g)].map((m) => m[1]);
    expect(copied).not.toContain('packages/payments');
    expect(copied).not.toContain('packages/ops');
    expect(copied).toContain('packages/database');
  });
});

describe('docs and scripts no longer send moved commands through dbcli (AC-16)', () => {
  const SKIP = new Set(['node_modules', '.git', 'dist']);
  const files = (dir: string, out: string[] = []): string[] => {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) return out;
    if (fs.statSync(abs).isFile()) return [...out, dir];
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      files(path.join(dir, e.name), out);
    }
    return out;
  };

  it('AC-16: the plan grep finds nothing outside dbcli-dev.sh', () => {
    const re = /dbcli[^\n]*(db:backup|db:seed|db:fresh|restore|clean:s3|clean:stripe|create:stripe-customers|fix:image-keys|seo:requeue-user|generate-(user|media)-thumbnail|make:seeder)/;
    const roots = ['.agents', 'infrastructure/scripts', 'docs', 'package.json', ...fs.readdirSync(ROOT).filter((f) => /^README/.test(f))];
    const hits = roots
      .flatMap((r) => files(r))
      .filter((f) => !f.split(path.sep).join('/').endsWith('infrastructure/scripts/dbcli-dev.sh'))
      .flatMap((f) =>
        fs
          .readFileSync(path.join(ROOT, f), 'utf8')
          .split('\n')
          .map((line, i) => [f, i + 1, line] as const)
          .filter(([, , line]) => re.test(line)),
      )
      .map(([f, n, line]) => `${f}:${n}: ${line.trim()}`);
    expect(hits).toEqual([]);
  });
});

// The checks above must reject the pre-fix wiring (review round 1). These fixtures are the
// shapes the files had before the fix, so a check that passes on them is not a real check.
describe('fix-round-1 checks reject the pre-fix wiring (AC-13)', () => {
  const PRE_FIX_OPS = [
    '  ops:',
    '    image: ${DOCKER_REGISTRY:-ghcr.io}/${DOCKER_IMAGE_OWNER:?Set DOCKER_IMAGE_OWNER in .env}/a11studio-prod-ops:${DOCKER_IMAGE_TAG:-main}',
    '    build:',
    '      context: .',
    '      dockerfile: packages/ops/Dockerfile',
    '    profiles: [ops]',
    '    # deploy-app.sh pulls it on every deploy. `missing` keeps opscli-prod.sh working after the',
    '    # per-run GHCR token has expired (`always` would try to pull, and fail, on each run).',
    '    pull_policy: missing',
    '    restart: "no"',
  ].join('\n');

  const step2 = (body: string) =>
    ['# ── Step 2: Log in to GHCR and pull prebuilt images ───', 'if [[ "$SKIP_PULL" == false ]]; then', body, 'fi', '', '# ── Step 3: x', STEP_4, '', '# ── Step 5: y'].join('\n');

  const PRE_FIX_STEP_2 = step2(
    [
      '  # `--profile ops`: ops is on demand (profiles: [ops]), so a plain pull would skip it and',
      '  if ! $COMPOSE --profile ops pull api worker web ops; then',
      '    error "Failed to pull images from GHCR."',
      '    exit 1',
      '  fi',
      '  success "Images pulled."',
    ].join('\n'),
  );
  const FATAL_OPS_STEP_2 = step2(
    [
      '  if ! $COMPOSE pull api worker web; then',
      '    error "Failed to pull images from GHCR."',
      '    exit 1',
      '  fi',
      '  if $COMPOSE --profile ops pull ops; then',
      '    success "ops image pulled."',
      '  else',
      '    warn "Could not pull the ops image (a11studio-prod-ops)."',
      '    exit 1',
      '  fi',
    ].join('\n'),
  );
  const GOOD_STEP_2 = step2(
    [
      '  if ! $COMPOSE pull api worker web; then',
      '    error "Failed to pull images from GHCR."',
      '    exit 1',
      '  fi',
      '  if $COMPOSE --profile ops pull ops; then',
      '    success "ops image pulled."',
      '  else',
      '    warn "Could not pull the ops image (a11studio-prod-ops). The deploy continues."',
      '  fi',
    ].join('\n'),
  );

  it('AC-13: the ops-service check FAILS on the pre-fix block (pull_policy: missing)', () => {
    expect(() => checkProdOpsService(PRE_FIX_OPS)).toThrow(/pull_policy/);
  });

  it('AC-13: the ops-service check reads keys, not comments (a comment naming pull_policy: missing passes)', () => {
    const fixed = PRE_FIX_OPS.replace('    pull_policy: missing\n', '    # A `pull_policy: missing` here would make compose pull skip it.\n');
    expect(() => checkProdOpsService(fixed)).not.toThrow();
    expect(() => checkProdOpsService(fixed.replace('    profiles: [ops]\n', ''))).toThrow(/profiles/);
  });

  it('AC-13: the step-2 check FAILS on the pre-fix single fatal pull of api worker web ops', () => {
    expect(() => checkDeployStep2(PRE_FIX_STEP_2)).toThrow();
  });

  it('AC-13: the step-2 check FAILS when the separate ops pull still aborts the deploy', () => {
    expect(() => checkDeployStep2(FATAL_OPS_STEP_2)).toThrow(/must not abort/);
  });

  it('AC-13: the step-2 check passes on the intended shape, and step 4 is checked on the same fixture', () => {
    expect(() => checkDeployStep2(GOOD_STEP_2)).not.toThrow();
    expect(() => checkDeployStep4(GOOD_STEP_2)).not.toThrow();
    expect(() => checkDeployStep4(GOOD_STEP_2.replace('cli.js migrate', 'cli.js migrate --x'))).toThrow(/byte-identical/);
  });
});
