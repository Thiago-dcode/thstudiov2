import type { MockInstance } from 'vitest';
vi.mock('@repo/common-lib/config', () => ({ config: () => ({ redis: { url: 'redis://stub' } }) }));

import fs from 'node:fs';
import path from 'node:path';
import { logBuffer } from '@repo/logging/config/logging';
import type { LogEntry } from '@repo/logging/config/logging';
import { audited, opscliTraceCarrier } from '../opscli-audit';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('audited (opscli)', () => {
  let added: LogEntry[];
  let events: string[];
  let flush: MockInstance;
  let settle: MockInstance;

  beforeEach(() => {
    added = [];
    events = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_logContext, entry) => {
      added.push(entry);
      events.push(`add:${entry.message}`);
    });
    settle = vi.spyOn(logBuffer, 'settle').mockImplementation(async () => {
      events.push('settle');
    });
    flush = vi.spyOn(logBuffer, 'flush');
  });
  afterEach(() => vi.restoreAllMocks());

  it('AC-22: logs started, settles BEFORE the action, then logs finished; never flushes', async () => {
    await audited('demo', async () => {
      events.push('action');
    })();
    expect(events.indexOf('settle')).toBeGreaterThan(events.indexOf('add:opscli command started'));
    expect(events.indexOf('action')).toBeGreaterThan(events.indexOf('settle'));
    expect(events.indexOf('add:opscli command finished')).toBeGreaterThan(events.indexOf('action'));
    expect(events[events.length - 1]).toBe('settle');
    expect(settle).toHaveBeenCalledTimes(2);
    expect(flush).not.toHaveBeenCalled();
  });

  it('AC-22: every line of one run shares one fresh UUID, written under service opscli, and opscliTraceCarrier() reads it', async () => {
    let seenByCarrier: unknown;
    await audited('demo', async () => {
      seenByCarrier = (opscliTraceCarrier().id as () => unknown)();
    })();
    const ids = added.map((e) => e.id);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toMatch(UUID);
    expect(new Set(ids).size).toBe(1);
    expect(seenByCarrier).toBe(ids[0]);
    for (const e of added) expect(e).toMatchObject({ service: 'opscli' });
  });

  it('AC-26: every line of a run is channel system, operation = command, request = { command }', async () => {
    await expect(
      audited('db:x', async () => {
        throw new Error('boom');
      })(),
    ).rejects.toThrow('boom');
    expect(added.map((e) => e.message)).toEqual(['opscli command started', 'opscli command failed']);
    for (const e of added) {
      expect(e).toMatchObject({ service: 'opscli', channel: 'system', operation: 'db:x', request: { command: 'db:x' } });
      expect(e.extraInfo ?? {}).not.toHaveProperty('operation');
    }
  });

  it('AC-26: opscliTraceCarrier() has exactly service, id and globalContext, read when a line is written', async () => {
    const carrier = opscliTraceCarrier();
    expect(Object.keys(carrier).sort()).toEqual(['globalContext', 'id', 'service']);
    expect(carrier.service).toBe('opscli');
    const read = () => ({
      id: (carrier.id as () => string | null)(),
      context: carrier.globalContext?.({} as never),
    });
    let inside: ReturnType<typeof read> | undefined;
    await audited('db:x', async () => {
      inside = read();
    })();
    expect(inside?.id).toMatch(UUID);
    expect(inside?.context).toEqual({ command: 'db:x' });
    expect(inside?.id).toBe(added[0].id);
  });

  it('AC-22: a second run gets a different id', async () => {
    await audited('demo', async () => undefined)();
    await audited('demo', async () => undefined)();
    const started = added.filter((e) => e.message === 'opscli command started').map((e) => e.id);
    expect(started).toHaveLength(2);
    expect(started[0]).not.toBe(started[1]);
  });

  it('AC-22: a failing action logs "failed", rethrows, settles in finally and never flushes', async () => {
    const failure = new Error('boom');
    await expect(
      audited('demo', async () => {
        throw failure;
      })(),
    ).rejects.toBe(failure);
    expect(added.map((e) => e.message)).toEqual(['opscli command started', 'opscli command failed']);
    expect(events[events.length - 1]).toBe('settle');
    expect(flush).not.toHaveBeenCalled();
  });

  it('AC-22: no ambient log context file, cli.ts uses parseAsync + settle + exit, seeds do not flush', () => {
    const bin = path.join(__dirname, '..');
    expect(fs.existsSync(path.join(bin, 'log-process.ts'))).toBe(false);
    const cli = fs.readFileSync(path.join(bin, 'cli.ts'), 'utf8');
    expect(cli).not.toContain('log-process');
    expect(cli).toContain('buildProgram().parseAsync(process.argv)');
    expect(cli).toMatch(/logBuffer\.settle\(\)/);
    expect(cli).toMatch(/process\.exit\(1\)/);
    expect(cli).toContain("setLogProcessService('opscli')");
    const seeds = path.join(bin, '..', 'seeds');
    for (const f of fs.readdirSync(seeds).filter((n) => n.endsWith('.ts'))) {
      expect(fs.readFileSync(path.join(seeds, f), 'utf8')).not.toMatch(/\.flush\(/);
    }
  });
});
