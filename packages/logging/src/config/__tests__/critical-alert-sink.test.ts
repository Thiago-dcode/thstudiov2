import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LogContext } from '../../services/log-service/types';
import { InMemoryLogBuffer } from '../../services/log-service/buffers/in-memory-log.buffer';
import { FileLogDriver } from '../../services/log-service/drivers/file-log.driver';
import { LogService } from '../../services/log-service/log.service';
import {
  buildLogEntry,
  emailCritical,
  getCriticalAlertSink,
  logBuffer,
  setCriticalAlertSink,
  type LogEntry,
} from '../logging';

// Plan backend-lib-split, decision 2: the critical-alert sink port in @repo/logging.

const SINK_KEY = Symbol.for('@repo/logging/criticalAlertSink');
const clearSink = () => {
  delete (globalThis as Record<symbol, unknown>)[SINK_KEY];
};

const logContext = (over: Partial<LogContext> = {}): LogContext => ({
  timestamp: new Date('2026-11-14T12:00:00.000Z'),
  level: 'critical',
  service: 'api',
  message: 'db exploded',
  format: 'json',
  id: 'req-42',
  logOptions: { channel: 'api.error', operation: 'create-media', status_code: 500 },
  ...over,
});

/** A logger like the factories build (callback `emailCritical`, entries by `buildLogEntry`), over its own buffer. */
const logger = () => {
  const buffer = new InMemoryLogBuffer<LogEntry>(new FileLogDriver());
  const service = new LogService<never, LogEntry>(
    { service: 'api', id: 'req-42', callback: emailCritical },
    buffer,
    buildLogEntry,
  );
  return { service, buffer };
};

describe('critical-alert sink (@repo/logging)', () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    clearSink();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    clearSink();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('AC-10: setCriticalAlertSink installs the sink that getCriticalAlertSink returns; the last call wins', () => {
    expect(getCriticalAlertSink()).toBeUndefined();
    const first = vi.fn().mockResolvedValue(undefined);
    const second = vi.fn().mockResolvedValue(undefined);
    setCriticalAlertSink(first);
    expect(getCriticalAlertSink()).toBe(first);
    setCriticalAlertSink(first);
    expect(getCriticalAlertSink()).toBe(first);
    setCriticalAlertSink(second);
    expect(getCriticalAlertSink()).toBe(second);
  });

  it('AC-10: the sink lives on globalThis under Symbol.for("@repo/logging/criticalAlertSink")', () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    setCriticalAlertSink(sink);
    expect((globalThis as Record<symbol, unknown>)[SINK_KEY]).toBe(sink);
  });

  it('AC-10: a second copy of the module (another bundle copy) sees the sink the first one installed', async () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    setCriticalAlertSink(sink);
    vi.resetModules();
    const copy = await import('../critical-alert-sink');
    expect(copy.getCriticalAlertSink).not.toBe(getCriticalAlertSink);
    expect(copy.getCriticalAlertSink()).toBe(sink);

    const other = vi.fn().mockResolvedValue(undefined);
    copy.setCriticalAlertSink(other);
    expect(getCriticalAlertSink()).toBe(other);
  });

  it('AC-10: emailCritical hands a critical line to the sink once, with the entry buildLogEntry builds', async () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    setCriticalAlertSink(sink);
    const ctx = logContext();
    await emailCritical(ctx);
    expect(sink).toHaveBeenCalledTimes(1);
    expect(sink.mock.calls[0][0]).toEqual(buildLogEntry(ctx));
  });

  it('AC-10: a logged critical line reaches the sink once with the written line\'s id, channel, operation and message', async () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    setCriticalAlertSink(sink);
    const { service, buffer } = logger();
    const add = vi.spyOn(buffer, 'add');
    service.critical('db exploded', { channel: 'api.error', operation: 'create-media', status_code: 500 });
    await buffer.settle();

    expect(add).toHaveBeenCalledTimes(1);
    const written = add.mock.calls[0][1];
    expect(sink).toHaveBeenCalledTimes(1);
    const delivered = sink.mock.calls[0][0] as LogEntry;
    expect(delivered).toEqual(written);
    expect(delivered).toMatchObject({ id: 'req-42', channel: 'api.error', operation: 'create-media', message: 'db exploded', level: 'CRITICAL' });
  });

  it.each(['info', 'warn', 'error'] as const)('AC-10: a %s line never calls the sink', async (level) => {
    const sink = vi.fn().mockResolvedValue(undefined);
    setCriticalAlertSink(sink);
    await emailCritical(logContext({ level }));
    const { service, buffer } = logger();
    service[level]('not critical', { channel: 'api.error' });
    await buffer.settle();
    expect(sink).not.toHaveBeenCalled();
  });

  it('AC-10: with no sink, a critical line neither throws nor rejects', async () => {
    await expect(emailCritical(logContext())).resolves.toBeUndefined();
    const { service, buffer } = logger();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => service.critical('no sink', { channel: 'api.error' })).not.toThrow();
    await buffer.settle();
    // The LogService swallows callback rejections with console.error; none must have happened.
    expect(error).not.toHaveBeenCalled();
  });

  it('AC-10/AC-12: with no sink under NODE_ENV=test there is no warning', async () => {
    expect(process.env.NODE_ENV).toBe('test');
    await emailCritical(logContext());
    await emailCritical(logContext());
    expect(warn).not.toHaveBeenCalled();
  });

  it('AC-12: with no sink outside NODE_ENV=test, the process warns exactly once on the console', async () => {
    vi.resetModules();
    const fresh = await import('../logging');
    vi.stubEnv('NODE_ENV', 'production');
    await fresh.emailCritical(logContext());
    await fresh.emailCritical(logContext({ message: 'another' }));
    await fresh.emailCritical(logContext({ level: 'info' }));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('criticalAlert: no sink installed, critical alert not mailed');
  });

  it('AC-12: outside NODE_ENV=test with a sink installed, nothing is warned', async () => {
    vi.resetModules();
    const fresh = await import('../logging');
    const sink = vi.fn().mockResolvedValue(undefined);
    fresh.setCriticalAlertSink(sink);
    vi.stubEnv('NODE_ENV', 'production');
    await fresh.emailCritical(logContext());
    expect(sink).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });

  it('AC-12: a non-critical line outside NODE_ENV=test with no sink does not warn', async () => {
    vi.resetModules();
    const fresh = await import('../logging');
    vi.stubEnv('NODE_ENV', 'production');
    await fresh.emailCritical(logContext({ level: 'error' }));
    expect(warn).not.toHaveBeenCalled();
  });

  it('AC-10: the process logger factories deliver critical lines through the installed sink', async () => {
    const sink = vi.fn().mockResolvedValue(undefined);
    setCriticalAlertSink(sink);
    const { logService } = await import('../logging');
    logService.api({ id: 'req-factory' }).critical('factory critical', { channel: 'api.error' });
    await logBuffer.settle();
    expect(sink).toHaveBeenCalledTimes(1);
    expect(sink.mock.calls[0][0]).toMatchObject({ id: 'req-factory', message: 'factory critical', service: 'api' });
  });
});

describe('Symbol.for registry keys (AC-13)', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

  it('AC-13: the log buffer key string is unchanged', () => {
    expect(read('logging.ts')).toContain("Symbol.for('@repo/backend-lib/logBuffer')");
    expect((globalThis as Record<symbol, unknown>)[Symbol.for('@repo/backend-lib/logBuffer')]).toBe(logBuffer);
  });

  it('AC-13: the process service key string is unchanged', () => {
    expect(read('log-process-service.ts')).toContain("Symbol.for('@repo/backend-lib/logProcessService')");
  });
});
