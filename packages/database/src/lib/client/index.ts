import { AsyncLocalStorage } from 'node:async_hooks';
import {
  DatabaseClient,
  DatabaseConfig,
  FullDatabaseConfig,
} from '@repo/common-lib/types/database';
import { Pool as PgPool, PoolClient as PgPoolClient } from 'pg';
import { ClientNotInitializedException } from './exceptions';
import {
  AdvisoryLockBusyError,
  DbTransactionAbortedException,
  DbUniqueViolationException,
  PG_UNIQUE_VIOLATION,
} from '../exceptions';
import { DEFAULT_DATABASE_SETTINGS } from '@repo/common-lib/constants/database';
import { setDatabaseCliConfig } from '../scripts/utils/config';
/**
 * The connection a transaction holds. Queries made inside the transaction callback find it through
 * `AsyncLocalStorage`, so every repository and `Query` call there joins the transaction without
 * being handed a connection.
 */
type TransactionScope = {
  connection: PgPoolClient;
  /**
   * The tail of this transaction's queries. One connection runs one query at a time, so queries
   * started together (a `Promise.all` inside the callback) are chained rather than sent at once.
   */
  tail: Promise<unknown>;
  /**
   * Set once the transaction stops taking queries, just before COMMIT or ROLLBACK is sent; see
   * {@link PostgresClient.activeScope}.
   */
  closed: boolean;
  /**
   * The first statement inside the transaction that failed. Postgres aborts the whole transaction on
   * any failure, so once this is set COMMIT can only roll back, even if the callback caught it.
   */
  failure?: unknown;
};

export class PostgresClient {
  protected client: PgPool | null = null;
  protected _initialized: boolean = false;
  private readonly transactionStorage = new AsyncLocalStorage<TransactionScope>();

  constructor(protected _config: FullDatabaseConfig) {
    // Don't call setup() in constructor - it's async
    // Setup will be called by initClient after construction
  }

  /**
   * Runs `fn` inside one database transaction: COMMIT when it resolves, ROLLBACK when it throws
   * (and the error is rethrown). Every query made while `fn` runs, through `Query` or any
   * repository, uses the transaction's connection.
   *
   * A transaction started inside another joins the outer one: there is a single COMMIT, at the end
   * of the outermost.
   *
   * Keep `fn` short and free of slow work (uploads, image processing, HTTP calls): it holds a pool
   * connection, and any row locks it took, until it returns.
   *
   * Any failed statement aborts the transaction, so catch-and-retry inside `fn` (a slug allocator
   * retrying a unique violation, say) cannot recover: every later statement fails too. If `fn`
   * catches such a failure and returns anyway, this throws {@link DbTransactionAbortedException}
   * instead of reporting a commit that saved nothing.
   */
  public async transaction<R>(fn: () => Promise<R>): Promise<R> {
    this.throwIfNotInitialized();
    if (this.activeScope()) return fn();

    const connection = await this.client!.connect();
    const scope: TransactionScope = { connection, tail: Promise.resolve(), closed: false };
    let broken: Error | undefined;
    try {
      await connection.query('BEGIN');
      const result = await this.transactionStorage.run(scope, fn);
      // Queries the callback started without awaiting still finish inside the transaction.
      await this.drainAndClose(scope);
      if (scope.failure !== undefined) throw new DbTransactionAbortedException(scope.failure);
      const commit = await connection.query('COMMIT');
      // Postgres answers COMMIT on an aborted transaction with a rollback, not an error.
      if (commit?.command === 'ROLLBACK') throw new DbTransactionAbortedException();
      return result;
    } catch (error) {
      await this.drainAndClose(scope);
      try {
        await connection.query('ROLLBACK');
      } catch (rollbackError) {
        // A connection that cannot roll back may still hold the open transaction: never reuse it.
        broken = rollbackError instanceof Error ? rollbackError : new Error(String(rollbackError));
      }
      throw error;
    } finally {
      scope.closed = true;
      connection.release(broken);
    }
  }

  /**
   * Runs `fn` while holding the session-level advisory lock `(namespace, key)`, or throws
   * {@link AdvisoryLockBusyError} without calling `fn` when another session holds it. Try-only: it
   * never waits.
   *
   * The lock lives on a dedicated pool connection that is checked out for `fn`'s whole duration, so
   * every held lock pins one pool slot (keep `2 × concurrent holders` well under the pool's `max`).
   * `fn` does not run in a transaction and its queries go through the pool as usual, not through
   * the lock connection. It nests safely with {@link transaction} (taken inside or outside) and with
   * locks in other namespaces.
   *
   * The unlock runs in `finally`. When it fails or reports the lock was not held, the connection is
   * destroyed rather than returned to the pool, so a lock can never leak to the next borrower.
   * `fn`'s result or error is passed through unchanged either way. If the connection drops while
   * `fn` runs, Postgres releases the lock; an error listener keeps that from crashing the process,
   * and callers must not rely on the lock for correctness beyond "usually exclusive".
   */
  public async withAdvisoryLock<R>(namespace: number, key: number, fn: () => Promise<R>): Promise<R> {
    this.throwIfNotInitialized();
    const connection = await this.client!.connect();
    // A dropped connection emits 'error' on the client; unhandled, that would crash the process.
    const onError = () => undefined;
    connection.on('error', onError);

    let acquired = false;
    try {
      const result = await connection.query('SELECT pg_try_advisory_lock($1::int, $2::int) AS locked', [
        namespace,
        key,
      ]);
      acquired = result?.rows?.[0]?.locked === true;
    } catch (error) {
      connection.off('error', onError);
      connection.release(error instanceof Error ? error : true);
      throw error;
    }
    if (!acquired) {
      connection.off('error', onError);
      connection.release();
      throw new AdvisoryLockBusyError(namespace, key);
    }

    try {
      return await fn();
    } finally {
      let destroy = false;
      try {
        const unlock = await connection.query('SELECT pg_advisory_unlock($1::int, $2::int) AS unlocked', [
          namespace,
          key,
        ]);
        destroy = unlock?.rows?.[0]?.unlocked !== true;
      } catch {
        destroy = true;
      }
      connection.off('error', onError);
      if (destroy) connection.release(true);
      else connection.release();
    }
  }

  /** Whether the caller is running inside {@link transaction}. */
  public get inTransaction(): boolean {
    return this.activeScope() !== null;
  }

  /**
   * The transaction the caller is running in, or null. A scope that is finishing or finished counts
   * as none: work the callback left running past its end (a fire-and-forget write) would otherwise
   * send queries behind COMMIT, to a connection that is about to go back to the pool.
   */
  private activeScope(): TransactionScope | null {
    const scope = this.transactionStorage.getStore();
    return scope && !scope.closed ? scope : null;
  }

  /**
   * Runs `query` on the active transaction's connection, after the transaction's earlier queries,
   * or returns `undefined` when there is no active transaction.
   */
  protected queryInTransaction(query: string, values?: any[]): Promise<any> | undefined {
    const scope = this.activeScope();
    if (!scope) return undefined;
    // `tail` never rejects (see below), so one query failing does not skip the ones after it.
    const run = scope.tail.then(() => scope.connection.query(query, values));
    scope.tail = run.catch((error) => {
      if (scope.failure === undefined) scope.failure = error ?? new Error('Query failed');
    });
    return run;
  }

  /**
   * Waits for every query queued on the scope, including any queued while waiting, then closes it.
   * The close happens in the same synchronous step as the check that nothing more is queued, so no
   * query can slip in between the last wait and COMMIT or ROLLBACK; later ones go to the pool.
   */
  private async drainAndClose(scope: TransactionScope): Promise<void> {
    let seen: Promise<unknown>;
    do {
      seen = scope.tail;
      await seen;
    } while (seen !== scope.tail);
    scope.closed = true;
  }

  protected throwIfNotInitialized() {
    if (!this._initialized || !this.client) {
      throw new ClientNotInitializedException();
    }
  }

  public async initialize(): Promise<void> {
    await this.setup();
    this._initialized = true;
  }
  public set config(config: FullDatabaseConfig) {
    this._config = config;
  }
  public get config() {
    return this._config;
  }
  public get initialized() {
    return this.client && this._initialized;
  }

  protected async setup(): Promise<void> {
    this.client = new PgPool({
      host: this.config.host,
      port: this.config.port,
      user: this.config.username,
      password: this.config.password,
      database: this.config.database,
      max: 30,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      // Every connection runs in UTC so timestamp handling is consistent; they are converted to
      // local time only for display. Sent as a startup parameter rather than a `SET` in the pool's
      // 'connect' handler: that un-awaited query overlapped the caller's first query on the same
      // client (pg's "client.query() when the client is already executing a query" deprecation,
      // an error in pg@9).
      options: '-c timezone=UTC',
    });
  }

  public async connect(): Promise<void> {
    // For pools, we don't need to explicitly connect
    // The pool manages connections automatically
  }

  public async disconnect(): Promise<void> {
    await this.client?.end();
  }

  public async query(query: string, values?: any[]): Promise<any> {
    try {
      const inTransaction = this.queryInTransaction(query, values);
      if (inTransaction) return await inTransaction;
      return await this.client?.query(query, values);
    } catch (error) {
      // Surface unique violations as a typed error so callers can recover (e.g. a slug
      // allocator that lost a race), instead of the raw driver error becoming a 500.
      const pgError = error as { code?: string; constraint?: string; message?: string };
      if (pgError?.code === PG_UNIQUE_VIOLATION) {
        throw new DbUniqueViolationException(
          pgError.message ?? 'Unique constraint violated',
          pgError.constraint,
        );
      }
      throw error;
    }
  }
}

let client: PostgresClient | null = null;

/** Postgres is the only database this package talks to; the name is what `getClientConfig` reports. */
const DATABASE_CLIENT: DatabaseClient = 'postgres';
let clientChoosen: DatabaseClient | null = null;

export const initClient = async (config: DatabaseConfig) => {
  // Create a new config object with default settings merged. `client` is whatever the caller
  // passed (or nothing, or a typo such as `DB_CLIENT=postgress`): it is replaced, because the
  // query builder still reads `config.client` and this package only talks to Postgres.
  const fullConfig: FullDatabaseConfig = {
    ...config,
    client: DATABASE_CLIENT,
    settings: {
      ...DEFAULT_DATABASE_SETTINGS,
      ...config?.settings,
    },
  };
  setDatabaseCliConfig(fullConfig.settings);
  if (client) {
    client.config = fullConfig;
    return client;
  }

  client = new PostgresClient(fullConfig);
  clientChoosen = DATABASE_CLIENT;
  // Initialize the client after construction
  if (!client.initialized) await client.initialize();
  return client;
};

export const killClient = async () => {
  if (client) {
    await client.disconnect();
  }
  client = null;
  clientChoosen = null;
};

export const getClient = () => {
  if (!client) {
    throw new ClientNotInitializedException();
  }
  return client;
};

export const getClientConfig = () => clientChoosen;
