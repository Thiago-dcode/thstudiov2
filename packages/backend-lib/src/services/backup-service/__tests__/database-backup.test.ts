const logger = vi.hoisted(() => ({
  info: vi.fn(),
  success: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  critical: vi.fn(),
  flush: vi.fn(),
}));
logger.flush.mockResolvedValue(undefined);
const mockLibConfigs: Record<string, any>[] = vi.hoisted(() => []);

const execFileMock = vi.hoisted(() => (vi.fn()));

vi.mock('@repo/logging/config/logging', async () => {
  const actual = (await vi.importActual<any>('@repo/logging/config/logging'));
  // Every factory hands its service and overrides to one mock, as the real ones build one config.
  const factory = (service: string | null) => (overrides: Record<string, unknown> = {}) => {
    if (service === null) mockLibConfigs.push(overrides);
    return logger;
  };
  return {
    ...actual,
    logService: { api: factory('api'), worker: factory('worker'), dbcli: factory('dbcli'), web: factory('web'), lib: factory(null) },
  };
});
vi.mock('@repo/logging/utils/console', () => ({
  __esModule: true,
  default: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock('../../../config/storage', () => ({ s3PrivateStorageConfig: () => ({}) }));
vi.mock('@repo/common-lib/config', () => ({
  config: () => ({
    app: { env: 'production', url: 'https://a11studio.com' },
    database: { database: 'db', host: 'h', port: 5432, username: 'u', password: 'SECRETDBPW' },
  }),
}));
vi.mock('node:child_process', () => ({ execFile: (...args: unknown[]) => execFileMock(...args) }));

import { backup } from '../database-backup';

describe('database backup alerting', () => {
  beforeEach(() => {
    Object.values(logger).forEach((fn) => fn.mockClear());
    mockLibConfigs.length = 0;
    execFileMock.mockReset();
  });

  it('AC-5: the backup logger is a lib logger on channel backup, operation backup, with a <op>-<ms> run id', async () => {
    execFileMock.mockImplementation(function (...args: unknown[]) {
      const cb = args[args.length - 1] as (err: Error | null) => void;
      cb(new Error('pg_dump: connection refused'));
    });
    await expect(backup({} as any)).rejects.toThrow();
    expect(mockLibConfigs).toEqual([{ defaultOptions: { channel: 'backup', operation: 'backup' }, id: expect.stringMatching(/^backup-\d+$/) }]);
  });

  it('AC-26: a pg_dump failure logs critical (not error), rethrows and never flushes', async () => {
    execFileMock.mockImplementation(function (...args: unknown[]) {
      const cb = args[args.length - 1] as (err: Error | null) => void;
      cb(new Error('pg_dump: connection refused'));
    });
    await expect(backup({} as any)).rejects.toThrow('pg_dump: connection refused');
    expect(logger.critical).toHaveBeenCalledTimes(1);
    const [message, options] = logger.critical.mock.calls[0];
    expect(message).toBe('Backup failed');
    expect(options.error.message).toBe('pg_dump: connection refused');
    expect(JSON.stringify(logger.critical.mock.calls[0])).not.toContain('SECRETDBPW');
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.flush).not.toHaveBeenCalled();
  });

  it('AC-26: an upload failure also logs critical', async () => {
    execFileMock.mockImplementation(function (...args: unknown[]) {
      const cb = args[args.length - 1] as (err: Error | null) => void;
      cb(null);
    });
    // The dump file is never created by the mock, so reading it fails the run.
    await expect(backup({ write: vi.fn(), head: vi.fn() } as any)).rejects.toBeDefined();
    expect(logger.critical).toHaveBeenCalledTimes(1);
    expect(logger.critical.mock.calls[0][0]).toBe('Backup failed');
  });
});
