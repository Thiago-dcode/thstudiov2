// One ordered `query` mock behind the real `Schema.raw` and the real `Alter` builder, so the test
// sees exactly what the migration sends to the database, in order.
const query = vi.hoisted(() => (vi.fn()));
vi.mock('../client', () => ({
  __esModule: true,
  getClient: () => ({
    query: (...args: unknown[]) => query(...args),
    config: { client: 'postgres', settings: { allowDrop: true } },
  }),
  getClientConfig: () => 'postgres',
}));

import { down, up } from '../../migrations/2026-12-01-14-14-32-675-add-complete-account-invitation-to-users';

const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const statements = () => query.mock.calls.map(([sql]) => flat(String(sql)));

const UP_ALTER =
  'ALTER TABLE users ADD COLUMN IF NOT EXISTS complete_account_invitation_started_at TIMESTAMP NOT NULL DEFAULT LOCALTIMESTAMP, ADD COLUMN IF NOT EXISTS complete_account_invitation_sent_at TIMESTAMP NOT NULL DEFAULT LOCALTIMESTAMP, ADD COLUMN IF NOT EXISTS complete_account_invitation_count SMALLINT NOT NULL DEFAULT 0;';
const DOWN_ALTER =
  'ALTER TABLE users DROP COLUMN IF EXISTS complete_account_invitation_count, DROP COLUMN IF EXISTS complete_account_invitation_sent_at, DROP COLUMN IF EXISTS complete_account_invitation_started_at;';

describe('migration add-complete-account-invitation-to-users', () => {
  beforeEach(() => query.mockReset().mockResolvedValue({ rows: [] }));

  it('AC-1: adds all three columns NOT NULL with LOCALTIMESTAMP / 0 defaults in ONE ALTER TABLE (default = backfill)', async () => {
    await up();

    const alters = statements().filter((s) => /^ALTER TABLE/i.test(s));
    expect(alters).toHaveLength(1);
    const [alter] = alters;
    expect(alter).toMatch(/^ALTER TABLE users /);
    expect(alter).toMatch(/ADD COLUMN IF NOT EXISTS complete_account_invitation_started_at TIMESTAMP NOT NULL DEFAULT LOCALTIMESTAMP\b/i);
    expect(alter).toMatch(/ADD COLUMN IF NOT EXISTS complete_account_invitation_sent_at TIMESTAMP NOT NULL DEFAULT LOCALTIMESTAMP\b/i);
    expect(alter).toMatch(/ADD COLUMN IF NOT EXISTS complete_account_invitation_count SMALLINT NOT NULL DEFAULT 0\b/i);
    // LOCALTIMESTAMP is the SQL function, not a quoted string literal (AC-17).
    expect(alter).not.toContain("'LOCALTIMESTAMP'");
    // Plain TIMESTAMP (without time zone), and no separate backfill UPDATE.
    expect(alter).not.toMatch(/WITH TIME ZONE|TIMESTAMPTZ/i);
    expect(statements().some((s) => /^UPDATE/i.test(s))).toBe(false);
  });

  it('AC-1: creates the partial pending index on started_at WHERE count < 3, after the columns', async () => {
    await up();

    const all = statements();
    const indexAt = all.findIndex((s) => /CREATE INDEX/i.test(s));
    const alterAt = all.findIndex((s) => /^ALTER TABLE/i.test(s));
    expect(alterAt).toBeGreaterThanOrEqual(0);
    expect(indexAt).toBeGreaterThan(alterAt);
    expect(all[indexAt]).toMatch(
      /CREATE INDEX IF NOT EXISTS idx_users_complete_account_invitation_pending ON users \(complete_account_invitation_started_at\) WHERE complete_account_invitation_count < 3$/,
    );
  });

  it('AC-1: down drops the index and then all three columns', async () => {
    await down();

    const all = statements();
    const dropIndexAt = all.findIndex((s) => /DROP INDEX IF EXISTS idx_users_complete_account_invitation_pending/.test(s));
    const alterAt = all.findIndex((s) => /^ALTER TABLE users/.test(s));
    expect(dropIndexAt).toBeGreaterThanOrEqual(0);
    expect(alterAt).toBeGreaterThan(dropIndexAt);
    for (const column of [
      'complete_account_invitation_started_at',
      'complete_account_invitation_sent_at',
      'complete_account_invitation_count',
    ]) {
      expect(all[alterAt]).toMatch(new RegExp(`DROP COLUMN IF EXISTS ${column}\\b`));
    }
  });

  it('AC-13 (#26): up sends exactly the planned ALTER, then the index, and nothing else', async () => {
    await up();

    expect(query).toHaveBeenCalledTimes(2);
    // Builder statement: exact bytes, single argument.
    expect(query.mock.calls[0]).toEqual([UP_ALTER]);
    expect(flat(query.mock.calls[1][0])).toBe(
      'CREATE INDEX IF NOT EXISTS idx_users_complete_account_invitation_pending ON users (complete_account_invitation_started_at) WHERE complete_account_invitation_count < 3',
    );
  });

  it('AC-13 (#26): down sends exactly the index drop, then the planned ALTER', async () => {
    await down();

    expect(query).toHaveBeenCalledTimes(2);
    expect(flat(query.mock.calls[0][0])).toBe('DROP INDEX IF EXISTS idx_users_complete_account_invitation_pending');
    expect(query.mock.calls[1]).toEqual([DOWN_ALTER]);
  });

  it('AC-5 (#26): a failing ALTER rejects up() with the same error and skips the index', async () => {
    const error = new Error('lock timeout');
    query.mockRejectedValueOnce(error);

    await expect(up()).rejects.toBe(error);
    expect(query).toHaveBeenCalledTimes(1);
  });
});
