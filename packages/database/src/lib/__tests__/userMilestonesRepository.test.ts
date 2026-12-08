/**
 * The Nest-free UserMilestonesRepository against a fake pg client: the SQL it sends and how it
 * reads the rows it gets back. Concurrency (AC-4) is checked live against Postgres, not here.
 */
const mockClient = vi.hoisted(() => ({
  config: { client: 'postgres' },
  calls: [] as { sql: string; values: unknown[] }[],
  rows: [] as Record<string, unknown>[],
  query: vi.fn(async (sql: string, values: unknown[]) => {
    mockClient.calls.push({ sql, values });
    return { rows: mockClient.rows, rowCount: mockClient.rows.length };
  }),
}));
vi.mock('../client', () => ({
  __esModule: true,
  getClient: () => mockClient,
  initClient: vi.fn(),
  killClient: vi.fn(),
}));

import { UserMilestonesRepository, rawRows } from '../repositories/user-milestones.repository';

const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();

describe('UserMilestonesRepository', () => {
  const repository = new UserMilestonesRepository();

  beforeEach(() => {
    mockClient.calls = [];
    mockClient.rows = [];
    mockClient.query.mockClear();
  });

  describe('record (AC-3)', () => {
    it('AC-3: is one INSERT ... ON CONFLICT (user_id, key) DO NOTHING', async () => {
      mockClient.rows = [{ id: 1 }];
      await repository.record(7, 'sign_up', { method: 'email' });

      expect(mockClient.calls).toHaveLength(1);
      const sql = squash(mockClient.calls[0].sql);
      expect(sql).toMatch(/^INSERT INTO user_milestones/i);
      expect(sql).toContain('ON CONFLICT (user_id, key) DO NOTHING');
      expect(sql).toMatch(/RETURNING id/i);
    });

    it('AC-3: binds user id, key and the params as JSON, never inlined', async () => {
      mockClient.rows = [{ id: 1 }];
      await repository.record(7, 'subscription_started:sub_1', { value: 10, is_trial: false });

      const [call] = mockClient.calls;
      expect(call.values).toEqual([7, 'subscription_started:sub_1', JSON.stringify({ value: 10, is_trial: false })]);
      expect(call.sql).not.toContain('sub_1');
    });

    it('AC-3: params default to an empty object', async () => {
      await repository.record(7, 'profile_completed');
      expect(mockClient.calls[0].values[2]).toBe('{}');
    });

    it('AC-3: returns true when a row was inserted', async () => {
      mockClient.rows = [{ id: 5 }];
      await expect(repository.record(7, 'sign_up', { method: 'email' })).resolves.toBe(true);
    });

    it('AC-3: returns false on conflict (no row returned) and never throws, twice in a row', async () => {
      mockClient.rows = [];
      await expect(repository.record(7, 'sign_up', { method: 'email' })).resolves.toBe(false);
      await expect(repository.record(7, 'sign_up', { method: 'email' })).resolves.toBe(false);
    });
  });

  describe('claim (AC-4)', () => {
    it('AC-4: is one UPDATE ... RETURNING that only takes the user\'s unclaimed rows in the window', async () => {
      await repository.claim(7);

      expect(mockClient.calls).toHaveLength(1);
      const sql = squash(mockClient.calls[0].sql);
      expect(sql).toMatch(/^UPDATE user_milestones/i);
      expect(sql).toMatch(/SET claimed_at = NOW\(\)/i);
      expect(sql).toContain('user_id = $1');
      expect(sql).toContain('claimed_at IS NULL');
      expect(sql).toMatch(/achieved_at > NOW\(\) - make_interval\(days => \$2::int\)/i);
      expect(sql).toMatch(/RETURNING key, params, achieved_at/i);
    });

    it('AC-4: binds the user id and the default window of 7 days', async () => {
      await repository.claim(7);
      expect(mockClient.calls[0].values).toEqual([7, 7]);
    });

    it('AC-4: the window is a bound parameter, not a literal', async () => {
      await repository.claim(7, 3);
      expect(mockClient.calls[0].values).toEqual([7, 3]);
      expect(mockClient.calls[0].sql).not.toMatch(/interval '\d+ days'/i);
    });

    it('AC-4: returns the rows the statement returned', async () => {
      const achieved_at = new Date('2026-11-28T10:00:00Z');
      mockClient.rows = [{ key: 'sign_up', params: { method: 'email' }, achieved_at }];
      await expect(repository.claim(7)).resolves.toEqual([
        { key: 'sign_up', params: { method: 'email' }, achieved_at },
      ]);
    });

    it('AC-4: returns an empty list when nothing is claimable', async () => {
      mockClient.rows = [];
      await expect(repository.claim(7)).resolves.toEqual([]);
    });
  });

  describe('rawRows', () => {
    it('reads both client result shapes and tolerates garbage', () => {
      expect(rawRows({ rows: [{ a: 1 }] })).toEqual([{ a: 1 }]);
      expect(rawRows([[{ a: 1 }]])).toEqual([{ a: 1 }]);
      expect(rawRows(undefined)).toEqual([]);
      expect(rawRows({})).toEqual([]);
    });
  });
});
