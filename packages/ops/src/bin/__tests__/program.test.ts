// ops-cli plan AC-2 / AC-3: `buildProgram()` registers exactly the 12 D1 commands with the old
// dbcli arguments and options, and every action calls the same script, prompts and confirm text
// as the old dbcli action. The script modules and `@repo/database/cli` prompts are mocked (real
// boundaries: DB, S3, Stripe, the worker queue, the TTY). The program itself is the unit under test.

const { calls, rec } = vi.hoisted(() => {
  const calls: string[] = [];
  const rec = (label: string, ret?: unknown) =>
    vi.fn(async (...args: unknown[]) => {
      calls.push(`${label}:${JSON.stringify(args)}`);
      return ret;
    });
  return { calls, rec };
});

vi.mock('@repo/logging/utils/console', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), success: vi.fn(), log: vi.fn() },
}));

vi.mock('@repo/database/cli', async () => {
  // MOVED_TO_OPSCLI stays real: the test checks opscli registers every value.
  const { MOVED_TO_OPSCLI } = await vi.importActual<typeof import('@repo/database/cli')>('@repo/database/cli');
  return {
    MOVED_TO_OPSCLI,
    confirmAction: vi.fn(async (msg: string) => {
      calls.push(`confirm:${msg}`);
      return true;
    }),
    migrateRefresh: vi.fn(async () => {
      calls.push('migrateRefresh');
    }),
    promptAppSecret: vi.fn(async () => {
      calls.push('promptAppSecret');
      return 'app-secret-typed';
    }),
    promptDestructivePassword: vi.fn(async () => {
      calls.push('promptDestructivePassword');
      return 'pw-typed';
    }),
  };
});

vi.mock('../opscli-audit', () => ({
  audited: vi.fn(
    (name: string, action: (...a: unknown[]) => unknown, positional: string[] = []) =>
      async (...args: unknown[]) => {
        calls.push(`audited:${name}:${positional.join(',')}`);
        await action(...args);
      },
  ),
}));

vi.mock('../../lib/scripts/seed', () => ({ seed: rec('seed') }));
vi.mock('../../lib/scripts/create-seed', () => ({ createSeeder: rec('createSeeder') }));
vi.mock('../../lib/scripts/clean-stripe', () => ({ cleanStripe: rec('cleanStripe') }));
vi.mock('../../lib/scripts/clean-s3', () => ({ cleanS3: rec('cleanS3') }));
vi.mock('../../lib/scripts/create-stripe-customers', () => ({ createStripeCustomers: rec('createStripeCustomers') }));
vi.mock('../../lib/scripts/fix-image-keys', () => ({ fixImageKeys: rec('fixImageKeys') }));
vi.mock('../../lib/scripts/requeue-user-seo', () => ({ requeueUserSeo: rec('requeueUserSeo') }));
vi.mock('../../lib/scripts/generate-user-thumbnails', () => ({ generateUserThumbnails: rec('generateUserThumbnails') }));
vi.mock('../../lib/scripts/generate-media-thumbnail', () => ({ generateMediaThumbnail: rec('generateMediaThumbnail') }));
vi.mock('../../lib/scripts/restore', () => ({
  resolveRestoreDate: rec('resolveRestoreDate', '2026-12-01'),
  restoreDatabase: rec('restoreDatabase'),
}));
vi.mock('../../lib/scripts/backup', () => ({ backupDatabase: rec('backupDatabase') }));

import type { Command } from 'commander';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Logger from '@repo/logging/utils/console';
import { MOVED_TO_OPSCLI, confirmAction } from '@repo/database/cli';
import * as cleanS3Mod from '../../lib/scripts/clean-s3';
import { buildProgram } from '../program';

class ExitError extends Error {
  constructor(readonly code: number | undefined) {
    super(`process.exit(${code})`);
  }
}

type Spec = {
  args: { name: string; required: boolean; variadic: boolean }[];
  options: { flags: string; mandatory: boolean }[];
  description: string;
};

// D1, with the argument/option shape and description of the old dbcli command (HEAD cli.ts).
// Only `db:restore`'s description changes (D1).
const D1: Record<string, Spec> = {
  'db:backup': {
    args: [],
    options: [],
    description: 'Run the database backup to S3 now, via the worker, and wait for the result',
  },
  'db:restore': {
    args: [{ name: 'date', required: true, variadic: false }],
    options: [{ flags: '--allow-production', mandatory: false }],
    description:
      'Restore the S3 database backup of a given day with pg_restore (APP_SECRET password required; destructive). Needs pg_restore: opscli-prod.sh runs it in the ops image',
  },
  'db:seed': { args: [], options: [{ flags: '-n, --name <string>', mandatory: false }], description: '' },
  'db:fresh': {
    args: [],
    options: [],
    description: 'migrate:refresh, clean:s3, clean:stripe, then db:seed (main). Password required; destructive.',
  },
  'db:make-seeder': {
    args: [{ name: 'seedName', required: true, variadic: false }],
    options: [],
    description: 'Create a new seeder',
  },
  'stripe:clean': {
    args: [],
    options: [],
    description: 'Delete all Stripe customers and subscriptions (password required; destructive)',
  },
  'stripe:create-customers': {
    args: [],
    options: [],
    description: 'Create Stripe customers for active users who do not have one',
  },
  's3:clean': { args: [], options: [], description: 'Empty the S3 bucket (password required; destructive)' },
  's3:fix-image-keys': {
    args: [],
    options: [
      { flags: '--apply', mandatory: false },
      { flags: '--delete-old', mandatory: false },
    ],
    description:
      'Copy extensionless avatar/banner/about images to .webp keys under their owner and update the rows (dry run unless --apply)',
  },
  'seo:requeue-user': {
    args: [{ name: 'username', required: true, variadic: false }],
    options: [],
    description: "Regenerate one artist's AI SEO on the next nightly run (bypasses the throttle)",
  },
  'media:thumbnails': {
    args: [],
    options: [
      { flags: '--user <id>', mandatory: true },
      { flags: '--dry-run', mandatory: false },
    ],
    description: 'Queue thumbnail regeneration via the worker for every image/GIF of one user (videos skipped)',
  },
  'media:thumbnail': {
    args: [],
    options: [
      { flags: '--media-id <id>', mandatory: true },
      { flags: '--dry-run', mandatory: false },
    ],
    description: 'Queue thumbnail regeneration via the worker for a single image/GIF',
  },
};

const shape = (cmd: Command): Spec => ({
  args: cmd.registeredArguments.map((a) => ({ name: a.name(), required: a.required, variadic: a.variadic })),
  options: cmd.options.map((o) => ({ flags: o.flags, mandatory: Boolean(o.mandatory) })),
  description: cmd.description(),
});

let exitSpy: ReturnType<typeof vi.spyOn>;
// A real process.exit never returns. Throwing models that, except inside db:fresh's try/catch,
// where a thrown exit(0) would be swallowed into exit(1); those tests record and return instead.
let exitThrows = true;

beforeEach(() => {
  calls.length = 0;
  exitThrows = true;
  exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    calls.push(`exit:${code}`);
    if (exitThrows) throw new ExitError(code);
  }) as never);
});
afterEach(() => exitSpy.mockRestore());

/** exitOverride + captured output on the program and every subcommand (settings are not inherited after creation). */
const prepared = (out: string[] = []) => {
  const program = buildProgram();
  for (const c of [program, ...program.commands]) {
    c.exitOverride().configureOutput({ writeOut: (s) => out.push(s), writeErr: (s) => out.push(s) });
  }
  return program;
};

const run = async (...argv: string[]) => {
  try {
    await prepared().parseAsync(argv, { from: 'user' });
    return undefined;
  } catch (error) {
    return error;
  }
};

describe('buildProgram() commands (AC-2)', () => {
  it('AC-2: program is opscli 1.0.0 with the D6 description', () => {
    const program = buildProgram();
    expect(program.name()).toBe('opscli');
    expect(program.version()).toBe('1.0.0');
    expect(program.description()).toBe('Operations CLI (backups, Stripe, S3, media, seeds)');
  });

  it('AC-2: registers exactly the 12 D1 command names, none hidden, no aliases', () => {
    const cmds = buildProgram().commands;
    expect(cmds.map((c) => c.name()).sort()).toEqual(Object.keys(D1).sort());
    for (const c of cmds) {
      expect(c.aliases(), c.name()).toEqual([]);
      expect((c as unknown as { _hidden: boolean })._hidden, c.name()).toBeFalsy();
    }
  });

  it.each(Object.keys(D1))('AC-2: %s has the old dbcli arguments, options and description', (name) => {
    const cmd = buildProgram().commands.find((c) => c.name() === name)!;
    expect(shape(cmd)).toEqual(D1[name]);
  });

  it.each(Object.keys(D1))('AC-2: `%s --help` renders and exits 0', async (name) => {
    const cmd = buildProgram().commands.find((c) => c.name() === name)!;
    expect(() => cmd.helpInformation()).not.toThrow();
    const out: string[] = [];
    const err = (await prepared(out).parseAsync([name, '--help'], { from: 'user' }).catch((e) => e)) as {
      exitCode?: number;
    };
    expect(err.exitCode).toBe(0);
    for (const o of D1[name].options) expect(out.join('')).toContain(o.flags);
    for (const a of D1[name].args) expect(out.join('')).toContain(a.name);
  });

  it('AC-2: `opscli --help` lists exactly the 12 commands', async () => {
    const out: string[] = [];
    const err = (await prepared(out).parseAsync(['--help'], { from: 'user' }).catch((e) => e)) as { exitCode?: number };
    expect(err.exitCode).toBe(0);
    const listed = [...out.join('').matchAll(/^ {2}([a-z0-9]+:[a-z-]+)/gm)].map((m) => m[1]);
    expect(listed.sort()).toEqual(Object.keys(D1).sort());
  });

  it('AC-2: every Object.values(MOVED_TO_OPSCLI) is a registered opscli command', () => {
    const names = new Set(buildProgram().commands.map((c) => c.name()));
    const values = Object.values(MOVED_TO_OPSCLI);
    expect(values).toHaveLength(12);
    for (const v of values) expect(names, v).toContain(v);
  });
});

describe('opscli actions match the old dbcli actions (AC-3)', () => {
  it('AC-3: db:backup is audited and calls backupDatabase()', async () => {
    expect(await run('db:backup')).toBeUndefined();
    expect(calls).toEqual(['audited:db:backup:', 'backupDatabase:[]']);
  });

  it('AC-3: db:restore calls promptAppSecret, then resolveRestoreDate, then confirms, then restores with the typed secret', async () => {
    expect(await run('db:restore', 'latest', '--allow-production')).toBeUndefined();
    expect(calls).toEqual([
      'audited:db:restore:date',
      'promptAppSecret',
      'resolveRestoreDate:["latest"]',
      'confirm:Are you sure?',
      `restoreDatabase:${JSON.stringify([{ date: '2026-12-01', password: 'app-secret-typed', allowProduction: true }])}`,
    ]);
    expect(Logger.warn).toHaveBeenCalledWith(
      '⚠️  This will REPLACE the data in the current database with the backup from 2026-12-01.',
    );
  });

  it('AC-3: db:restore without --allow-production passes allowProduction false; a declined confirm exits 0 without restoring', async () => {
    vi.mocked(confirmAction).mockResolvedValueOnce(false);
    const err = await run('db:restore', '2026-10-22');
    expect(err).toBeInstanceOf(ExitError);
    expect((err as ExitError).code).toBe(0);
    expect(calls.some((c) => c.startsWith('restoreDatabase'))).toBe(false);
    expect(Logger.info).toHaveBeenCalledWith('Restore cancelled.');
  });

  it('AC-3: db:seed -n roles is audited and calls seed("roles")', async () => {
    expect(await run('db:seed', '-n', 'roles')).toBeUndefined();
    expect(calls).toEqual(['audited:db:seed:', 'seed:["roles"]']);
  });

  it('AC-3: db:make-seeder is NOT audited and calls createSeeder(name)', async () => {
    expect(await run('db:make-seeder', 'widgets')).toBeUndefined();
    expect(calls).toEqual(['createSeeder:["widgets"]']);
  });

  it('AC-3: db:fresh runs password -> confirm -> migrateRefresh -> cleanS3 -> cleanStripe -> seed(main), then exits 0', async () => {
    exitThrows = false;
    expect(await run('db:fresh')).toBeUndefined();
    expect(calls).toEqual([
      'audited:db:fresh:',
      'promptDestructivePassword',
      'confirm:Are you sure?',
      'migrateRefresh',
      `cleanS3:${JSON.stringify([{ exitProcess: false, password: 'pw-typed' }])}`,
      `cleanStripe:${JSON.stringify([{ exitProcess: false, password: 'pw-typed' }])}`,
      `seed:${JSON.stringify(['main', { exitProcess: false }])}`,
      'exit:0',
    ]);
  });

  it('AC-3: db:fresh exits 1 when any step throws, and stops there', async () => {
    exitThrows = false;
    vi.mocked(cleanS3Mod.cleanS3).mockRejectedValueOnce(new Error('S3 AccessDenied'));
    expect(await run('db:fresh')).toBeUndefined();
    expect(cleanS3Mod.cleanS3).toHaveBeenCalledWith({ exitProcess: false, password: 'pw-typed' });
    expect(calls.slice(-2)).toEqual(['migrateRefresh', 'exit:1']);
    expect(calls.filter((c) => c.startsWith('exit:'))).toEqual(['exit:1']);
    expect(calls.some((c) => c.startsWith('cleanStripe') || c.startsWith('seed'))).toBe(false);
  });

  it('AC-3: db:fresh never spawns a process (source has no child_process / dbcli shell-out)', () => {
    const src = ['program.ts', 'cli.ts']
      .map((f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'))
      .join('\n')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(src).not.toMatch(/child_process|execa|\bspawn\(|\bexec(Sync)?\(|\bfork\(/);
    expect(src).not.toMatch(/\bdbcli\b|packages\/database|cli\.js/);
    expect(src).toMatch(/import\s*\{[^}]*\bmigrateRefresh\b[^}]*\}\s*from\s*'@repo\/database\/cli'/);
  });

  it.each([
    ['stripe:clean', 'cleanStripe', '⚠️  This will delete ALL Stripe customers and subscriptions!'],
    ['s3:clean', 'cleanS3', '⚠️  This will delete ALL objects in the S3 bucket!'],
  ])('AC-3: %s prompts the destructive password, confirms, then calls %s({ password })', async (cmd, fn, warn) => {
    expect(await run(cmd)).toBeUndefined();
    expect(calls).toEqual([
      `audited:${cmd}:`,
      'promptDestructivePassword',
      'confirm:Are you sure?',
      `${fn}:${JSON.stringify([{ password: 'pw-typed' }])}`,
    ]);
    expect(Logger.warn).toHaveBeenCalledWith(warn);
  });

  it('AC-3: stripe:create-customers is audited and calls createStripeCustomers()', async () => {
    expect(await run('stripe:create-customers')).toBeUndefined();
    expect(calls).toEqual(['audited:stripe:create-customers:', 'createStripeCustomers:[]']);
  });

  it.each([
    [[], { apply: false, deleteOld: false }],
    [['--apply'], { apply: true, deleteOld: false }],
    [['--apply', '--delete-old'], { apply: true, deleteOld: true }],
  ])('AC-3: s3:fix-image-keys %j calls fixImageKeys(%j)', async (flags, expected) => {
    expect(await run('s3:fix-image-keys', ...flags)).toBeUndefined();
    expect(calls).toEqual(['audited:s3:fix-image-keys:', `fixImageKeys:${JSON.stringify([expected])}`]);
  });

  it('AC-3: seo:requeue-user <username> is audited with the username positional and calls requeueUserSeo', async () => {
    expect(await run('seo:requeue-user', 'alice')).toBeUndefined();
    expect(calls).toEqual(['audited:seo:requeue-user:username', 'requeueUserSeo:["alice"]']);
  });

  it('AC-3: media:thumbnails --user 12 --dry-run calls generateUserThumbnails({ userId: 12, dryRun: true })', async () => {
    expect(await run('media:thumbnails', '--user', '12', '--dry-run')).toBeUndefined();
    expect(calls).toEqual([
      'audited:media:thumbnails:',
      `generateUserThumbnails:${JSON.stringify([{ userId: 12, dryRun: true }])}`,
    ]);
  });

  it('AC-3: media:thumbnail --media-id 7 calls generateMediaThumbnail({ mediaId: 7, dryRun: false })', async () => {
    expect(await run('media:thumbnail', '--media-id', '7')).toBeUndefined();
    expect(calls).toEqual([
      'audited:media:thumbnail:',
      `generateMediaThumbnail:${JSON.stringify([{ mediaId: 7, dryRun: false }])}`,
    ]);
  });

  it.each([
    ['media:thumbnails', '--user', '0', '❌ --user must be a positive integer id, got "0".'],
    ['media:thumbnail', '--media-id', 'abc', '❌ --media-id must be a positive integer id, got "abc".'],
  ])('AC-3: %s %s %s exits 1 with the old parsePositiveId message and queues nothing', async (cmd, flag, value, msg) => {
    const err = await run(cmd, flag, value);
    expect((err as ExitError).code).toBe(1);
    expect(Logger.error).toHaveBeenCalledWith(msg);
    expect(calls.some((c) => c.startsWith('generate'))).toBe(false);
  });

  it('AC-3: media:thumbnails without the required --user is a commander error, the script never runs', async () => {
    const err = (await run('media:thumbnails')) as { code?: string };
    expect(err.code).toBe('commander.missingMandatoryOptionValue');
    expect(calls.some((c) => c.startsWith('generate'))).toBe(false);
  });
});

// AC-2 smoke against the built bin, only when dist is present (run `pnpm --filter @repo/ops build`).
const DIST_CLI = path.join(__dirname, '..', '..', '..', 'dist', 'src', 'bin', 'cli.js');
describe.skipIf(!fs.existsSync(DIST_CLI))('built opscli --help (AC-2)', () => {
  const env = { ...process.env, STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY ?? 'sk_test_dummy', REDIS_URL: process.env.REDIS_URL ?? 'redis://127.0.0.1:6399' };
  const cwd = path.join(__dirname, '..', '..', '..');
  const help = (...args: string[]) => spawnSync(process.execPath, [DIST_CLI, ...args, '--help'], { cwd, env, encoding: 'utf8', timeout: 60_000 });

  it('AC-2: `node dist/src/bin/cli.js --help` exits 0 and lists the 12 commands', () => {
    const r = help();
    expect(r.status, r.stderr).toBe(0);
    for (const name of Object.keys(D1)) expect(r.stdout).toContain(name);
  });

  it.each(Object.keys(D1))('AC-2: `node dist/src/bin/cli.js %s --help` exits 0', (name) => {
    const r = help(name);
    expect(r.status, r.stderr).toBe(0);
    for (const o of D1[name].options) expect(r.stdout).toContain(o.flags);
  });
});
