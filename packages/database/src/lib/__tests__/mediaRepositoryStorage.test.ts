/**
 * MediaRepository's storage quota helpers against a fake pg client: the SQL sent and how the rows
 * are read. That the lock really serialises two jobs is checked live against Postgres, not here.
 */
const mockClient = vi.hoisted(() => {
  const client = {
    config: { client: 'postgres' },
    calls: [] as { sql: string; values: unknown[] }[],
    rows: [] as Record<string, unknown>[],
    /** Statements the transaction sent, to show the callback ran between BEGIN and COMMIT. */
    transactionOpen: false,
    query: vi.fn(async (sql: string, values: unknown[]) => {
      client.calls.push({ sql, values });
      return { rows: client.rows, rowCount: client.rows.length };
    }),
    transaction: vi.fn(async (fn: () => Promise<unknown>) => {
      client.calls.push({ sql: 'BEGIN', values: [] });
      try {
        return await fn();
      } finally {
        client.calls.push({ sql: 'COMMIT', values: [] });
      }
    }),
  };
  return client;
});
vi.mock('../client', () => ({
  __esModule: true,
  getClient: () => mockClient,
  initClient: vi.fn(),
  killClient: vi.fn(),
}));

import { MediaRepository } from '../repositories/media.repository';

const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();

describe('MediaRepository storage quota helpers', () => {
  const repository = new MediaRepository();

  beforeEach(() => {
    mockClient.calls = [];
    mockClient.rows = [];
    mockClient.query.mockClear();
    mockClient.transaction.mockClear();
  });

  describe('sumStorageBytes', () => {
    it('adds the same three byte columns as MediaHelper.storageBytes, for live rows of one user', async () => {
      mockClient.rows = [{ total: '12345' }];

      await expect(repository.sumStorageBytes(7)).resolves.toBe(12345);

      const sql = squash(mockClient.calls[0].sql);
      expect(sql).toContain('COALESCE(bytes, 0)');
      // The thumbnail is inside previews_bytes: counted once, as MediaHelper does.
      expect(sql).toContain('COALESCE(previews_bytes, thumbnail_bytes, 0)');
      expect(sql).toContain('COALESCE(video_preview_bytes, 0)');
      expect(sql).toContain('user_id = $1');
      expect(sql).toContain('deleted_at IS NULL');
      expect(mockClient.calls[0].values).toEqual([7, null]);
    });

    it('leaves out the media being completed when given its id', async () => {
      mockClient.rows = [{ total: 0 }];

      await repository.sumStorageBytes(7, 21);

      expect(squash(mockClient.calls[0].sql)).toContain('id <> $2::int');
      expect(mockClient.calls[0].values).toEqual([7, 21]);
    });

    it('is 0 for a user with no rows', async () => {
      mockClient.rows = [];
      await expect(repository.sumStorageBytes(7)).resolves.toBe(0);
    });
  });

  describe('withStorageLock', () => {
    it('takes the per-user advisory lock first, then runs the callback, inside one transaction', async () => {
      const result = await repository.withStorageLock(42, async () => {
        await mockClient.query('INSIDE', []);
        return 'done';
      });

      expect(result).toBe('done');
      expect(mockClient.calls.map((call) => squash(call.sql))).toEqual([
        'BEGIN',
        'SELECT pg_advisory_xact_lock($1::int, $2::int)',
        'INSIDE',
        'COMMIT',
      ]);
      // Two-int form: a fixed namespace, then the user id, so it never collides with another lock.
      expect(mockClient.calls[1].values).toEqual([7001, 42]);
    });

    it('does not run the callback when the lock cannot be taken', async () => {
      mockClient.query.mockRejectedValueOnce(new Error('lock failed'));
      const fn = vi.fn();

      await expect(repository.withStorageLock(42, fn)).rejects.toThrow('lock failed');
      expect(fn).not.toHaveBeenCalled();
    });
  });
});
