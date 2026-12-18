// ops-cli plan AC-4 (map) / AC-6: the `@repo/database/cli` surface that dbcli and opscli share.
const { order } = vi.hoisted(() => ({ order: [] as string[] }));
vi.mock('../../scripts/rollback', () => ({
  rollback: vi.fn(async (...args: unknown[]) => {
    order.push(`rollback:${JSON.stringify(args)}`);
  }),
}));
vi.mock('../../scripts/migrate', () => ({
  migrate: vi.fn(async (...args: unknown[]) => {
    order.push(`migrate:${JSON.stringify(args)}`);
    return { genEntities: [] };
  }),
}));

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as cli from '../index';
import { rollback } from '../../scripts/rollback';
import { migrate } from '../../scripts/migrate';

const PKG_ROOT = path.join(__dirname, '..', '..', '..', '..');
const REPO_ROOT = path.join(PKG_ROOT, '..', '..');

// D3: every runtime name the barrel must export (types are checked by the compiler, not here).
const D3_NAMES = [
  'connectDb',
  'migrate',
  'rollback',
  'migrateRefresh',
  'DESTRUCTIVE_PASSWORD_ENV',
  'APP_SECRET_ENV',
  'verifyDestructivePassword',
  'verifyAppSecret',
  'confirmAction',
  'askPassword',
  'promptDestructivePassword',
  'promptAppSecret',
  'MOVED_TO_OPSCLI',
];

// D1: old dbcli name -> opscli name.
const D1_PAIRS: Record<string, string> = {
  'db:backup': 'db:backup',
  restore: 'db:restore',
  'db:seed': 'db:seed',
  'db:fresh': 'db:fresh',
  'make:seeder': 'db:make-seeder',
  'clean:stripe': 'stripe:clean',
  'create:stripe-customers': 'stripe:create-customers',
  'clean:s3': 's3:clean',
  'fix:image-keys': 's3:fix-image-keys',
  'seo:requeue-user': 'seo:requeue-user',
  'generate-user-thumbnails': 'media:thumbnails',
  'generate-media-thumbnail': 'media:thumbnail',
};

describe('@repo/database/cli (AC-6)', () => {
  beforeEach(() => {
    order.length = 0;
  });

  it('AC-6: package.json exports "./cli" -> ./dist/src/lib/cli/index.js', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8'));
    expect(pkg.exports['./cli']).toBe('./dist/src/lib/cli/index.js');
  });

  it.each(['apps/api', 'apps/worker', 'packages/ops'])('AC-6: "@repo/database/cli" resolves from %s', (dir) => {
    const req = createRequire(path.join(REPO_ROOT, dir, 'package.json'));
    const resolved = req.resolve('@repo/database/cli');
    expect(resolved.split(path.sep).join('/')).toMatch(/packages\/database\/dist\/src\/lib\/cli\/index\.js$/);
  });

  it('AC-6: the barrel exports every D3 name', () => {
    for (const name of D3_NAMES) expect(cli, name).toHaveProperty(name);
    for (const fn of D3_NAMES.filter((n) => !/_ENV$|MOVED/.test(n))) {
      expect(typeof (cli as Record<string, unknown>)[fn], fn).toBe('function');
    }
    expect(cli.DESTRUCTIVE_PASSWORD_ENV).toEqual(expect.any(String));
    expect(cli.APP_SECRET_ENV).toEqual(expect.any(String));
  });

  it('AC-6: migrateRefresh() awaits rollback(null, { exitProcess: false }) and then migrate({ exitProcess: false })', async () => {
    let releaseRollback!: () => void;
    vi.mocked(rollback).mockImplementationOnce(
      (...args: unknown[]) =>
        new Promise<void>((resolve) => {
          order.push(`rollback:${JSON.stringify(args)}`);
          releaseRollback = resolve;
        }) as never,
    );
    const done = cli.migrateRefresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(migrate).not.toHaveBeenCalled(); // awaited, not fired in parallel
    releaseRollback();
    await done;
    expect(order).toEqual(['rollback:[null,{"exitProcess":false}]', 'migrate:[{"exitProcess":false}]']);
  });

  it('AC-6: migrateRefresh() rejects (does not exit) when rollback fails, and skips migrate', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    vi.mocked(rollback).mockRejectedValueOnce(new Error('rollback failed'));
    await expect(cli.migrateRefresh()).rejects.toThrow('rollback failed');
    expect(migrate).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
    exit.mockRestore();
  });

  it('AC-4: MOVED_TO_OPSCLI has exactly the 12 D1 pairs', () => {
    expect(cli.MOVED_TO_OPSCLI).toEqual(D1_PAIRS);
  });

  it('AC-6: the no-TTY prompt error uses the D3 wording', () => {
    const prompts = fs.readFileSync(path.join(__dirname, '..', 'prompts.ts'), 'utf8');
    expect(prompts).toContain(
      'No interactive TTY — cannot prompt for password. Re-run via dbcli-prod.sh / opscli-prod.sh from a real terminal (those scripts allocate -it).',
    );
  });

  it('AC-6: askPassword with no TTY logs the D3 error and exits 1', async () => {
    const isTTY = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: false, configurable: true });
    const exit = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw Object.assign(new Error(`exit ${code}`), { code });
    }) as never);
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    try {
      await expect(cli.askPassword('pw')).rejects.toMatchObject({ code: 1 });
      const printed = [...err.mock.calls, ...log.mock.calls].flat().join(' ');
      expect(printed).toContain('opscli-prod.sh');
    } finally {
      Object.defineProperty(process.stdin, 'isTTY', { value: isTTY, configurable: true });
      exit.mockRestore();
      err.mockRestore();
      log.mockRestore();
    }
  });
});
