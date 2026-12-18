/**
 * The Nest-free UserSessionsRepository against a fake pg client: the one query it sends and how
 * it reads the answer.
 */
const mockClient = vi.hoisted(() => ({
  config: { client: 'postgres' },
  query: vi.fn(),
}));
vi.mock('../client', () => ({
  __esModule: true,
  getClient: () => mockClient,
  initClient: vi.fn(),
  killClient: vi.fn(),
}));

import { UserSessionsRepository } from '../repositories/user-sessions.repository';

const NOW = new Date('2026-01-02T03:04:05.000Z');
const session = { user_id: 41, user_auth_device_id: 73, token: 'header.payload.signature' };

/** The bound value that `<column> <operator> $n` compares the column with. */
const boundTo = (column: string, operator: string) => {
  const [sql, values] = mockClient.query.mock.calls[0] as [string, unknown[]];
  const where = sql.slice(sql.search(/\bwhere\b/i));
  const match = new RegExp(`\\b${column}"?\\s*${operator}\\s*\\$(\\d+)`).exec(where);
  if (!match) throw new Error(`no "${column} ${operator} $n" in: ${where}`);
  return values[Number(match[1]) - 1];
};

describe('UserSessionsRepository.hasActiveSession (database)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    mockClient.query.mockResolvedValue({ rows: [], rowCount: 0 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('AC-10: sends one query on user_sessions filtered by user, device, token and expires_at > now', async () => {
    await new UserSessionsRepository().hasActiveSession(session);

    expect(mockClient.query).toHaveBeenCalledTimes(1);
    const sql = mockClient.query.mock.calls[0]![0] as string;
    expect(sql).toMatch(/\bfrom\s+"?user_sessions\b/i);
    expect(sql).not.toMatch(/\bor\b/i);
    expect(boundTo('user_id', '=')).toBe(41);
    expect(boundTo('user_auth_device_id', '=')).toBe(73);
    expect(boundTo('token', '=')).toBe(session.token);
    expect(new Date(boundTo('expires_at', '>') as string | Date)).toEqual(NOW);
  });

  it('AC-10: binds every value instead of writing it into the SQL', async () => {
    const token = "x' OR '1'='1";
    await new UserSessionsRepository().hasActiveSession({ ...session, token });

    const sql = mockClient.query.mock.calls[0]![0] as string;
    expect(sql).not.toContain(token);
    expect(sql).not.toMatch(/\b(41|73|2026)\b/);
    expect(boundTo('token', '=')).toBe(token);
  });

  it('AC-10: is true when a row matches', async () => {
    mockClient.query.mockResolvedValue({ rows: [{ id: 1, exists: true }], rowCount: 1 });

    expect(await new UserSessionsRepository().hasActiveSession(session)).toBe(true);
  });

  it('AC-10: is false when no row matches', async () => {
    expect(await new UserSessionsRepository().hasActiveSession(session)).toBe(false);
  });

  it('AC-10: lets a database error through', async () => {
    const error = new Error('connection refused');
    mockClient.query.mockRejectedValue(error);

    await expect(new UserSessionsRepository().hasActiveSession(session)).rejects.toBe(error);
  });
});
