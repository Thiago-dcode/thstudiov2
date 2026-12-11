import { DatabaseConfig } from '@repo/common-lib/types/database';

/** A fake pg pool client that records its statements and how many ran at once. */
type FakeConnection = {
  statements: string[];
  maxInFlight: number;
  inFlight: number;
  failOn: Set<string>;
  /** Statement -> error to throw (default: a plain Error). */
  errors: Map<string, unknown>;
  /** Statement -> result to return instead of the default. */
  results: Map<string, unknown>;
  query: ReturnType<typeof vi.fn>;
  release: ReturnType<typeof vi.fn>;
};

const makeConnection = (): FakeConnection => {
  const connection: FakeConnection = {
    statements: [],
    maxInFlight: 0,
    inFlight: 0,
    failOn: new Set(),
    errors: new Map(),
    results: new Map(),
    query: vi.fn(),
    release: vi.fn(),
  };
  connection.query.mockImplementation(async (sql: string) => {
    connection.inFlight += 1;
    connection.maxInFlight = Math.max(connection.maxInFlight, connection.inFlight);
    // Yield, so overlapping calls would actually overlap.
    await new Promise((resolve) => setTimeout(resolve, 1));
    connection.inFlight -= 1;
    connection.statements.push(sql);
    if (connection.errors.has(sql)) throw connection.errors.get(sql);
    if (connection.failOn.has(sql)) throw new Error(`failed: ${sql}`);
    if (connection.results.has(sql)) return connection.results.get(sql);
    return { rows: [{ sql }], rowCount: 1, command: sql.split(' ')[0] };
  });
  return connection;
};

const connections: FakeConnection[] = [];
const poolQuery = vi.fn(async (sql: string) => ({ rows: [{ sql, pool: true }], rowCount: 1 }));

vi.mock('pg', () => ({
  Pool: vi.fn().mockImplementation(function () {
    return {
      connect: vi.fn(async () => {
        const connection = makeConnection();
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
import { DbTransactionAbortedException, DbUniqueViolationException } from '../exceptions';

const config: DatabaseConfig = {
  client: 'postgres',
  host: 'localhost',
  port: 5432,
  username: 'postgres',
  password: 'password',
  database: 'test',
};

describe('Client.transaction (postgres)', () => {
  beforeEach(async () => {
    await killClient();
    connections.length = 0;
    poolQuery.mockClear();
    await initClient(config);
  });

  it('runs the callback on one connection between BEGIN and COMMIT, then releases it', async () => {
    const result = await getClient().transaction(async () => {
      await getClient().query('SELECT 1');
      await getClient().query('SELECT 2');
      return 'done';
    });

    expect(result).toBe('done');
    expect(connections).toHaveLength(1);
    expect(connections[0].statements).toEqual(['BEGIN', 'SELECT 1', 'SELECT 2', 'COMMIT']);
    expect(connections[0].release).toHaveBeenCalledWith(undefined);
    expect(poolQuery).not.toHaveBeenCalled();
  });

  it('rolls back and rethrows when the callback throws', async () => {
    const failure = new Error('boom');
    await expect(
      getClient().transaction(async () => {
        await getClient().query('UPDATE x');
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(connections[0].statements).toEqual(['BEGIN', 'UPDATE x', 'ROLLBACK']);
    expect(connections[0].release).toHaveBeenCalledWith(undefined);
  });

  it('rolls back when a query inside fails', async () => {
    await expect(
      getClient().transaction(async () => {
        connections[0].failOn.add('BAD');
        await getClient().query('BAD');
      }),
    ).rejects.toThrow('failed: BAD');

    expect(connections[0].statements).toEqual(['BEGIN', 'BAD', 'ROLLBACK']);
  });

  it('discards the connection when ROLLBACK itself fails', async () => {
    await expect(
      getClient().transaction(async () => {
        connections[0].failOn.add('ROLLBACK');
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    const [released] = connections[0].release.mock.calls[0];
    expect(released).toBeInstanceOf(Error);
  });

  it('a nested transaction joins the outer one: one BEGIN and one COMMIT', async () => {
    await getClient().transaction(async () => {
      await getClient().query('A');
      await getClient().transaction(async () => {
        expect(getClient().inTransaction).toBe(true);
        await getClient().query('B');
      });
    });

    expect(connections).toHaveLength(1);
    expect(connections[0].statements).toEqual(['BEGIN', 'A', 'B', 'COMMIT']);
  });

  it('sends queries started together one at a time, in order', async () => {
    await getClient().transaction(async () => {
      await Promise.all([
        getClient().query('Q1'),
        getClient().query('Q2'),
        getClient().query('Q3'),
      ]);
    });

    expect(connections[0].maxInFlight).toBe(1);
    expect(connections[0].statements).toEqual(['BEGIN', 'Q1', 'Q2', 'Q3', 'COMMIT']);
  });

  it('waits for queries the callback did not await before committing', async () => {
    await getClient().transaction(async () => {
      void getClient().query('NOT AWAITED');
    });

    expect(connections[0].statements).toEqual(['BEGIN', 'NOT AWAITED', 'COMMIT']);
  });

  it('a query made after the transaction ended goes to the pool, not the released connection', async () => {
    let later: (() => Promise<unknown>) | undefined;
    await getClient().transaction(async () => {
      later = () => getClient().query('AFTER');
    });

    expect(getClient().inTransaction).toBe(false);
    await later!();
    expect(connections[0].statements).toEqual(['BEGIN', 'COMMIT']);
    expect(poolQuery).toHaveBeenCalledWith('AFTER', undefined);
  });

  it('concurrent transactions each get their own connection', async () => {
    await Promise.all([
      getClient().transaction(async () => {
        await getClient().query('T1');
      }),
      getClient().transaction(async () => {
        await getClient().query('T2');
      }),
    ]);

    expect(connections).toHaveLength(2);
    const statements = connections.map((c) => c.statements.join(','));
    expect(statements).toEqual(
      expect.arrayContaining(['BEGIN,T1,COMMIT', 'BEGIN,T2,COMMIT']),
    );
  });

  it('queries outside a transaction still use the pool', async () => {
    await getClient().query('PLAIN');
    expect(poolQuery).toHaveBeenCalledWith('PLAIN', undefined);
    expect(connections).toHaveLength(0);
  });

  it('Query.transaction hands the builder to the callback and routes its queries', async () => {
    const result = await Query.transaction(async (query) => {
      const res = await query.raw('SELECT pg_advisory_xact_lock($1)', [42]);
      return res.rows[0].sql;
    });

    expect(result).toBe('SELECT pg_advisory_xact_lock($1)');
    expect(connections[0].statements).toEqual([
      'BEGIN',
      'SELECT pg_advisory_xact_lock($1)',
      'COMMIT',
    ]);
  });

  it('a failure the callback caught still rolls back, and the transaction throws instead of reporting success', async () => {
    await expect(
      getClient().transaction(async () => {
        await getClient().query('INSERT 1');
        connections[0].failOn.add('INSERT DUP');
        try {
          await getClient().query('INSERT DUP');
        } catch {
          // swallowed on purpose
        }
        return 'resolved';
      }),
    ).rejects.toBeInstanceOf(DbTransactionAbortedException);

    expect(connections[0].statements).toEqual(['BEGIN', 'INSERT 1', 'INSERT DUP', 'ROLLBACK']);
  });

  it('throws when Postgres answers COMMIT with a rollback', async () => {
    await expect(
      getClient().transaction(async () => {
        connections[0].results.set('COMMIT', { rows: [], rowCount: 0, command: 'ROLLBACK' });
        await getClient().query('SELECT 1');
      }),
    ).rejects.toBeInstanceOf(DbTransactionAbortedException);
  });

  it('a query sent while COMMIT runs goes to the pool, not behind COMMIT on the transaction connection', async () => {
    let late: Promise<unknown> | undefined;
    await getClient().transaction(async () => {
      await getClient().query('INSIDE');
      // Fires once the callback has returned, while COMMIT is in flight.
      setTimeout(() => {
        late = getClient().query('LATE');
      }, 0);
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await late;

    expect(connections[0].statements).toEqual(['BEGIN', 'INSIDE', 'COMMIT']);
    expect(poolQuery).toHaveBeenCalledWith('LATE', undefined);
  });

  it('maps a unique violation inside a transaction to DbUniqueViolationException', async () => {
    await expect(
      getClient().transaction(async () => {
        connections[0].errors.set(
          'INSERT DUP',
          Object.assign(new Error('duplicate key'), { code: '23505', constraint: 'media_pkey' }),
        );
        await getClient().query('INSERT DUP');
      }),
    ).rejects.toBeInstanceOf(DbUniqueViolationException);

    expect(connections[0].statements).toEqual(['BEGIN', 'INSERT DUP', 'ROLLBACK']);
  });

  it('BEGIN failing: the callback never runs and the connection is released', async () => {
    const fn = vi.fn();
    const pending = getClient().transaction(fn);
    // The fake connection exists once connect() resolved; fail its BEGIN.
    await new Promise((resolve) => setImmediate(resolve));
    connections[0].failOn.add('BEGIN');
    await expect(pending).rejects.toThrow('failed: BEGIN');

    expect(fn).not.toHaveBeenCalled();
    expect(connections[0].release).toHaveBeenCalledTimes(1);
  });

  it('COMMIT failing: rolls back, rethrows and releases', async () => {
    await expect(
      getClient().transaction(async () => {
        connections[0].failOn.add('COMMIT');
        await getClient().query('SELECT 1');
      }),
    ).rejects.toThrow('failed: COMMIT');

    expect(connections[0].statements).toEqual(['BEGIN', 'SELECT 1', 'COMMIT', 'ROLLBACK']);
    expect(connections[0].release).toHaveBeenCalledWith(undefined);
  });
});
