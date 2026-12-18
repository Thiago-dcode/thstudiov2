/**
 * PostgresClient.withAdvisoryLock against a fake pg pool (plan AC-3). The real lock semantics
 * (a second session is refused, the lock is released afterwards) are checked against local
 * Postgres in client-advisory-lock.live.test.ts.
 */
import { DatabaseConfig } from '@repo/common-lib/types/database';

type FakeConnection = {
  statements: { sql: string; values: unknown[] }[];
  /** SQL prefix -> result or thrown error. */
  responses: Map<string, { result?: unknown; error?: unknown }>;
  listeners: Map<string, Set<(...args: unknown[]) => void>>;
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  off: ReturnType<typeof vi.fn>;
  removeListener: ReturnType<typeof vi.fn>;
  /** Listener count at the moment release() was called. */
  listenersAtRelease: number | null;
};

const TRY = 'SELECT pg_try_advisory_lock';
const UNLOCK = 'SELECT pg_advisory_unlock';

const errorListenerCount = (connection: FakeConnection) => connection.listeners.get('error')?.size ?? 0;

const makeConnection = (): FakeConnection => {
  const connection: FakeConnection = {
    statements: [],
    responses: new Map(),
    listeners: new Map(),
    query: vi.fn(),
    release: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    removeListener: vi.fn(),
    listenersAtRelease: null,
  };
  connection.responses.set(TRY, { result: { rows: [{ locked: true, pg_try_advisory_lock: true }], rowCount: 1 } });
  connection.responses.set(UNLOCK, { result: { rows: [{ unlocked: true, pg_advisory_unlock: true }], rowCount: 1 } });
  connection.query.mockImplementation(async (sql: string, values: unknown[] = []) => {
    connection.statements.push({ sql, values });
    for (const [prefix, response] of connection.responses) {
      if (sql.startsWith(prefix)) {
        if (response.error) throw response.error;
        return response.result;
      }
    }
    return { rows: [], rowCount: 0 };
  });
  const add = (event: string, listener: (...args: unknown[]) => void) => {
    if (!connection.listeners.has(event)) connection.listeners.set(event, new Set());
    connection.listeners.get(event)!.add(listener);
    return connection;
  };
  const remove = (event: string, listener: (...args: unknown[]) => void) => {
    connection.listeners.get(event)?.delete(listener);
    return connection;
  };
  connection.on.mockImplementation(add);
  connection.off.mockImplementation(remove);
  connection.removeListener.mockImplementation(remove);
  connection.release.mockImplementation(() => {
    connection.listenersAtRelease = errorListenerCount(connection);
  });
  return connection;
};

const connections: FakeConnection[] = [];
/** Applied to the next connection the pool hands out. */
let configureNext: ((connection: FakeConnection) => void) | null = null;
const poolQuery = vi.fn(async (sql: string) => ({ rows: [{ sql, pool: true }], rowCount: 1 }));

vi.mock('pg', () => ({
  Pool: vi.fn().mockImplementation(function () {
    return {
      connect: vi.fn(async () => {
        const connection = makeConnection();
        if (configureNext) configureNext(connection);
        connections.push(connection);
        return connection;
      }),
      end: vi.fn().mockResolvedValue(undefined),
      query: poolQuery,
      on: vi.fn(),
    };
  }),
}));

import { initClient, killClient, getClient } from '../client';
import { Query } from '../facades';
import { AdvisoryLockBusyError } from '../exceptions';

const config: DatabaseConfig = {
  client: 'postgres',
  host: 'localhost',
  port: 5432,
  username: 'postgres',
  password: 'password',
  database: 'test',
};

const squash = (sql: string) => sql.replace(/\s+/g, ' ').trim();

describe('PostgresClient.withAdvisoryLock', () => {
  beforeEach(async () => {
    await killClient();
    connections.length = 0;
    configureNext = null;
    poolQuery.mockClear();
    await initClient(config);
  });

  it('AC-3: acquired path tries the lock on a dedicated connection, runs fn, unlocks and releases normally', async () => {
    const fn = vi.fn(async () => 'result');

    await expect(getClient().withAdvisoryLock(7002, 42, fn)).resolves.toBe('result');

    expect(fn).toHaveBeenCalledTimes(1);
    expect(connections).toHaveLength(1);
    const statements = connections[0].statements.map((s) => ({ sql: squash(s.sql), values: s.values }));
    expect(statements).toHaveLength(2);
    expect(statements[0].sql).toMatch(/^SELECT pg_try_advisory_lock\(\$1::int, \$2::int\)/);
    expect(statements[0].values).toEqual([7002, 42]);
    expect(statements[1].sql).toMatch(/^SELECT pg_advisory_unlock\(\$1::int, \$2::int\)/);
    expect(statements[1].values).toEqual([7002, 42]);
    expect(connections[0].release).toHaveBeenCalledTimes(1);
    // release() with no argument (or a falsy one) returns the connection to the pool.
    expect(connections[0].release.mock.calls[0][0]).toBeFalsy();
  });

  it('AC-3: Query.withAdvisoryLock delegates to the client', async () => {
    await expect(Query.withAdvisoryLock(7002, 9, async () => 'via-query')).resolves.toBe('via-query');
    expect(connections[0].statements[0].values).toEqual([7002, 9]);
  });

  it('AC-3: busy path throws AdvisoryLockBusyError, does not call fn and releases the connection normally', async () => {
    configureNext = (connection) =>
      connection.responses.set(TRY, { result: { rows: [{ locked: false, pg_try_advisory_lock: false }], rowCount: 1 } });
    const fn = vi.fn(async () => 'never');

    const error = await getClient()
      .withAdvisoryLock(7002, 42, fn)
      .then(
        () => null,
        (e) => e,
      );

    expect(error).toBeInstanceOf(AdvisoryLockBusyError);
    expect(error.name).toBe('AdvisoryLockBusyError');
    expect(error.namespace).toBe(7002);
    expect(error.key).toBe(42);
    expect(fn).not.toHaveBeenCalled();
    // No unlock for a lock that was never taken.
    expect(connections[0].statements.map((s) => s.sql).some((sql) => sql.startsWith(UNLOCK))).toBe(false);
    expect(connections[0].release).toHaveBeenCalledTimes(1);
    expect(connections[0].release.mock.calls[0][0]).toBeFalsy();
  });

  it('AC-3: when fn throws, unlock still runs and the same error is rethrown', async () => {
    const failure = new Error('job failed');

    await expect(
      getClient().withAdvisoryLock(7002, 42, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(connections[0].statements.map((s) => s.sql).some((sql) => sql.startsWith(UNLOCK))).toBe(true);
    expect(connections[0].release).toHaveBeenCalledTimes(1);
    expect(connections[0].release.mock.calls[0][0]).toBeFalsy();
  });

  it('AC-3: when unlock throws, the connection is destroyed and fn result is kept', async () => {
    configureNext = (connection) => connection.responses.set(UNLOCK, { error: new Error('connection lost') });

    await expect(getClient().withAdvisoryLock(7002, 42, async () => 'kept')).resolves.toBe('kept');

    expect(connections[0].release).toHaveBeenCalledTimes(1);
    expect(connections[0].release).toHaveBeenCalledWith(true);
  });

  it('AC-3: when unlock returns false, the connection is destroyed and fn result is kept', async () => {
    configureNext = (connection) =>
      connection.responses.set(UNLOCK, { result: { rows: [{ unlocked: false, pg_advisory_unlock: false }], rowCount: 1 } });

    await expect(getClient().withAdvisoryLock(7002, 42, async () => 'kept')).resolves.toBe('kept');

    expect(connections[0].release).toHaveBeenCalledWith(true);
  });

  it('AC-3: fn error passes through unchanged even when unlock also fails', async () => {
    configureNext = (connection) => connection.responses.set(UNLOCK, { error: new Error('unlock failed') });
    const failure = new Error('job failed');

    await expect(
      getClient().withAdvisoryLock(7002, 42, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(connections[0].release).toHaveBeenCalledWith(true);
  });

  it('AC-3: fn runs with no transaction and its queries go to the pool, not the lock connection', async () => {
    await getClient().withAdvisoryLock(7002, 42, async () => {
      expect(getClient().inTransaction).toBe(false);
      await getClient().query('SELECT inside_fn');
    });

    expect(poolQuery).toHaveBeenCalledWith('SELECT inside_fn', undefined);
    const lockStatements = connections[0].statements.map((s) => s.sql);
    expect(lockStatements).not.toContain('SELECT inside_fn');
    expect(lockStatements.some((sql) => /^(BEGIN|COMMIT|ROLLBACK)/.test(sql))).toBe(false);
  });

  it('AC-3: an error listener is attached while the lock is held and removed before release', async () => {
    let listenersDuringFn = -1;
    await getClient().withAdvisoryLock(7002, 42, async () => {
      listenersDuringFn = errorListenerCount(connections[0]);
      // A dropped connection emitting 'error' while held must not throw.
      for (const listener of connections[0].listeners.get('error') ?? []) {
        expect(() => listener(new Error('terminated'))).not.toThrow();
      }
    });

    expect(listenersDuringFn).toBeGreaterThanOrEqual(1);
    expect(connections[0].listenersAtRelease).toBe(0);
    expect(errorListenerCount(connections[0])).toBe(0);
  });

  it('AC-3: the error listener is also removed before release on the busy path', async () => {
    configureNext = (connection) =>
      connection.responses.set(TRY, { result: { rows: [{ locked: false, pg_try_advisory_lock: false }], rowCount: 1 } });

    await expect(getClient().withAdvisoryLock(7002, 42, async () => 'x')).rejects.toBeInstanceOf(AdvisoryLockBusyError);
    expect(connections[0].listenersAtRelease).toBe(0);
  });
});
