// ops-cli plan AC-10 / AC-11 (Logging section): the audit lines one opscli run writes, captured at
// the log buffer (the boundary to Redis). The real `audited` and `logService.opscli` are under test.
// The Stripe client is built at import time (program -> clean-stripe); its key is never used here.
vi.mock('@repo/common-lib/config', () => ({
  config: () => ({ redis: { url: 'redis://stub' }, stripe: { secretKey: 'sk_test_dummy', webhookSecret: 'whsec_dummy' } }),
}));

// Boundaries for the end-to-end s3:clean flow: the TTY prompts, the storage config and the S3 client.
vi.mock('@repo/database/cli', () => ({
  DESTRUCTIVE_PASSWORD_ENV: 'DESTRUCTIVE_PASSWORD',
  verifyDestructivePassword: vi.fn(() => true),
  promptDestructivePassword: vi.fn(async () => 'pw-secret'),
  promptAppSecret: vi.fn(async () => 'app-secret-value'),
  confirmAction: vi.fn(async () => true),
  migrateRefresh: vi.fn(),
  MOVED_TO_OPSCLI: {},
}));
vi.mock('@repo/common-lib/config/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/common-lib/config/utils')>();
  const storage = {
    bucket: 'bucket-x',
    region: 'eu-west-1',
    accessKeyId: 'AKIA-TEST',
    secretAccessKey: 's3-secret-key',
    signedUrlExpiration: 60,
  };
  return {
    ...actual,
    getConfigValue: vi.fn((key: string) => {
      if (key === 'storage') return storage;
      const real = (actual.getConfigValue as (k: string) => unknown)(key) as Record<string, unknown> | undefined;
      // The Stripe client is built at import time (program -> clean-stripe); it needs a key, never used.
      return key === 'stripe' ? { ...real, secretKey: 'sk_test_dummy' } : real;
    }),
  };
});
const { deleteDirectory } = vi.hoisted(() => ({ deleteDirectory: vi.fn() }));
vi.mock('@repo/backend-lib/services/storage-service', () => ({
  FactoryStorageService: { create: vi.fn(() => ({ deleteDirectory })) },
}));
vi.mock('@repo/logging/utils/console', () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), success: vi.fn(), log: vi.fn() },
}));

import type { MockInstance } from 'vitest';
import { logBuffer } from '@repo/logging/config/logging';
import type { LogEntry } from '@repo/logging/config/logging';
import { audited, opscliTraceCarrier } from '../opscli-audit';
import { buildProgram } from '../program';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('opscli audit lines (AC-10, AC-11)', () => {
  let added: LogEntry[];
  let events: string[];
  let flush: MockInstance;

  beforeEach(() => {
    added = [];
    events = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => {
      added.push(entry);
      events.push(`add:${entry.message}`);
    });
    vi.spyOn(logBuffer, 'settle').mockImplementation(async () => {
      events.push('settle');
    });
    flush = vi.spyOn(logBuffer, 'flush');
  });
  afterEach(() => vi.restoreAllMocks());

  it('AC-10: a successful stripe:clean run writes exactly started then finished, both info, service opscli, channel system, one shared UUID', async () => {
    let carrierId: unknown;
    await audited('stripe:clean', async () => {
      events.push('action');
      carrierId = (opscliTraceCarrier().id as () => unknown)();
    })();

    expect(added.map((e) => [e.message, e.level])).toEqual([
      ['opscli command started', 'INFO'],
      ['opscli command finished', 'INFO'],
    ]);
    for (const e of added) {
      expect(e).toMatchObject({
        service: 'opscli',
        channel: 'system',
        operation: 'stripe:clean',
        request: { command: 'stripe:clean' },
      });
    }
    expect(added[0].id).toMatch(UUID);
    expect(added[1].id).toBe(added[0].id);
    expect(carrierId).toBe(added[0].id);
    expect(typeof (added[1].extraInfo as { duration_ms?: unknown }).duration_ms).toBe('number');
  });

  it('AC-10: the started line is settled before the action runs, and the run never flushes', async () => {
    await audited('stripe:clean', async () => {
      events.push('action');
    })();
    expect(events.slice(0, 3)).toEqual(['add:opscli command started', 'settle', 'action']);
    expect(flush).not.toHaveBeenCalled();
  });

  it('AC-11: an action that throws writes exactly one "opscli command failed" line at error with operation, duration_ms, error_name, error_message and the run id, and rethrows', async () => {
    class S3Rejected extends Error {
      name = 'AccessDenied';
    }
    const failure = new S3Rejected('S3 rejected DeleteObjects');
    await expect(audited('s3:clean', async () => Promise.reject(failure))()).rejects.toBe(failure);

    const failed = added.filter((e) => e.message === 'opscli command failed');
    expect(failed).toHaveLength(1);
    expect(added.map((e) => e.message)).toEqual(['opscli command started', 'opscli command failed']);
    expect(failed[0]).toMatchObject({ level: 'ERROR', service: 'opscli', channel: 'system', operation: 's3:clean' });
    expect(failed[0].id).toBe(added[0].id);
    expect(failed[0].id).toMatch(UUID);
    expect(failed[0].extraInfo).toMatchObject({
      error_name: 'AccessDenied',
      error_message: 'S3 rejected DeleteObjects',
    });
    expect(typeof (failed[0].extraInfo as { duration_ms?: unknown }).duration_ms).toBe('number');
    expect(added.some((e) => e.level === 'CRITICAL')).toBe(false);
  });

  it('AC-11: { password: "pw-secret", apply: true } — pw-secret appears nowhere in the written entries; only LOGGED_ARGS keys are logged', async () => {
    await expect(
      audited('s3:fix-image-keys', async () => {
        throw new Error('boom');
      })({ password: 'pw-secret', apply: true, appSecret: 'app-secret-value', databaseUrl: 'postgres://u:p@h/db' }),
    ).rejects.toThrow('boom');

    const dump = JSON.stringify(added);
    expect(dump).not.toContain('pw-secret');
    expect(dump).not.toContain('app-secret-value');
    expect(dump).not.toContain('postgres://');
    expect(added[0].extraInfo).toEqual({ apply: true });
  });

  it('AC-11: every LOGGED_ARGS key is logged (snake_case), and nothing outside the allow-list', async () => {
    await audited(
      'x',
      async () => undefined,
      ['date', 'username'],
    )('2026-12-01', 'alice', {
      name: 'roles',
      allowProduction: true,
      apply: true,
      deleteOld: false,
      dryRun: true,
      user: '12',
      mediaId: '7',
      password: 'pw-secret',
      steps: '3',
    });
    expect(added[0].extraInfo).toEqual({
      date: '2026-12-01',
      username: 'alice',
      name: 'roles',
      allow_production: true,
      apply: true,
      delete_old: false,
      dry_run: true,
      user: 12,
      media_id: 7,
    });
  });

  it('AC-11: end to end, `s3:clean` with S3 rejecting writes started (no password, no S3 secret) and the process exits 1', async () => {
    deleteDirectory.mockRejectedValueOnce(Object.assign(new Error('Access Denied'), { name: 'AccessDenied' }));
    const exits: (number | undefined)[] = [];
    // process.exit never returns: model it as a throw the CLI cannot catch.
    vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      exits.push(code);
      throw Object.assign(new Error(`exit ${code}`), { name: 'ProcessExit' });
    }) as never);

    const program = buildProgram();
    for (const c of [program, ...program.commands]) c.exitOverride();
    await program.parseAsync(['s3:clean'], { from: 'user' }).catch(() => undefined);

    expect(deleteDirectory).toHaveBeenCalledWith('');
    expect(exits[0]).toBe(1);
    expect(added[0]).toMatchObject({ message: 'opscli command started', level: 'INFO', operation: 's3:clean' });
    const dump = JSON.stringify(added);
    expect(dump).not.toContain('pw-secret');
    expect(dump).not.toContain('s3-secret-key');
    // Characterization (see tests.md): cleanS3 calls process.exit(1) itself (exitProcess defaults
    // to true, unchanged from dbcli), so in a real process `audited` never reaches its catch and
    // no "opscli command failed" line is written for this flow. The only "failed" line here is
    // the artefact of the mocked exit throwing, and it names that artefact, not the S3 error.
    const failed = added.filter((e) => e.message === 'opscli command failed');
    for (const f of failed) expect((f.extraInfo as { error_name?: string }).error_name).toBe('ProcessExit');
  });
});
