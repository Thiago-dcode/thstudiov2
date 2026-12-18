/**
 * PostgresClient.withAdvisoryLock against a real local Postgres (plan AC-3/AC-4): a second session
 * is refused while the first holds the lock, the lock is released afterwards (also after fn
 * throws), and fn's queries run on another session than the one holding the lock.
 *
 * Reads DB_* from the repo-root .env. Skips itself when no Postgres is reachable (CI without a DB).
 * Takes no row locks and writes nothing; keys sit near the int4 maximum so they never match a real
 * media id.
 */
import path from 'node:path';
import { config as loadConfig } from '@repo/common-lib/config';
import { DatabaseConfig } from '@repo/common-lib/types/database';
import { initClient, killClient, getClient } from '../client';
import { AdvisoryLockBusyError } from '../exceptions';
import { ADVISORY_LOCK_NAMESPACE } from '../client/advisory-lock-namespaces';
import { MediaRepository } from '../repositories/media.repository';

const KEY_BASE = 2_147_000_000 + Math.floor(Math.random() * 400_000);
let nextKey = KEY_BASE;
const freshKey = () => nextKey++;

let live = false;

const heldBy = async (namespace: number, key: number): Promise<number[]> => {
  const result = await getClient().query(
    `SELECT pid FROM pg_locks WHERE locktype = 'advisory' AND classid = $1::int::oid AND objid = $2::int::oid AND objsubid = 2 AND granted`,
    [namespace, key],
  );
  return result.rows.map((row: { pid: number }) => Number(row.pid));
};

describe('withAdvisoryLock (live Postgres)', () => {
  beforeAll(async () => {
    try {
      const root = path.resolve(__dirname, '..', '..', '..', '..', '..', '.env');
      const db = loadConfig(root).database;
      const dbConfig: DatabaseConfig = {
        client: 'postgres',
        host: db.host,
        port: db.port,
        username: db.username,
        password: db.password,
        database: db.database,
      };
      await killClient();
      await initClient(dbConfig);
      await getClient().query('SELECT 1');
      live = true;
    } catch {
      live = false;
    }
  });

  afterAll(async () => {
    await killClient();
  });

  it('AC-3: a second session is refused with AdvisoryLockBusyError while the first holds the lock', async (ctx) => {
    if (!live) ctx.skip();
    const key = freshKey();
    let release!: () => void;
    const holding = new Promise<void>((resolve) => (release = resolve));
    let entered!: () => void;
    const inside = new Promise<void>((resolve) => (entered = resolve));

    const first = getClient().withAdvisoryLock(ADVISORY_LOCK_NAMESPACE.MEDIA, key, async () => {
      entered();
      await holding;
      return 'first';
    });
    await inside;

    const secondFn = vi.fn(async () => 'second');
    const error = await getClient()
      .withAdvisoryLock(ADVISORY_LOCK_NAMESPACE.MEDIA, key, secondFn)
      .then(
        () => null,
        (e) => e,
      );
    expect(error).toBeInstanceOf(AdvisoryLockBusyError);
    expect(error.namespace).toBe(ADVISORY_LOCK_NAMESPACE.MEDIA);
    expect(error.key).toBe(key);
    expect(secondFn).not.toHaveBeenCalled();

    release();
    await expect(first).resolves.toBe('first');

    // Released: the next caller gets it, and no session holds it afterwards.
    await expect(getClient().withAdvisoryLock(ADVISORY_LOCK_NAMESPACE.MEDIA, key, async () => 'third')).resolves.toBe(
      'third',
    );
    expect(await heldBy(ADVISORY_LOCK_NAMESPACE.MEDIA, key)).toEqual([]);
  });

  it('AC-3: fn queries run on a different session than the lock holder, outside a transaction', async (ctx) => {
    if (!live) ctx.skip();
    const key = freshKey();

    const observed = await getClient().withAdvisoryLock(ADVISORY_LOCK_NAMESPACE.MEDIA, key, async () => {
      const holders = await heldBy(ADVISORY_LOCK_NAMESPACE.MEDIA, key);
      const self = await getClient().query(
        'SELECT pg_backend_pid() AS pid, now() = statement_timestamp() AS autocommit',
      );
      return { holders, pid: Number(self.rows[0].pid), autocommit: self.rows[0].autocommit };
    });

    expect(observed.holders).toHaveLength(1);
    expect(observed.holders).not.toContain(observed.pid);
    // In autocommit each statement is its own transaction, so now() equals statement_timestamp().
    expect(observed.autocommit).toBe(true);
  });

  it('AC-3: the lock is released when fn throws, and the error passes through', async (ctx) => {
    if (!live) ctx.skip();
    const key = freshKey();
    const failure = new Error('boom');

    await expect(
      getClient().withAdvisoryLock(ADVISORY_LOCK_NAMESPACE.MEDIA, key, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(await heldBy(ADVISORY_LOCK_NAMESPACE.MEDIA, key)).toEqual([]);
  });

  it('AC-3: different keys and namespaces do not block each other', async (ctx) => {
    if (!live) ctx.skip();
    const key = freshKey();

    const result = await getClient().withAdvisoryLock(ADVISORY_LOCK_NAMESPACE.MEDIA, key, async () =>
      Promise.all([
        getClient().withAdvisoryLock(ADVISORY_LOCK_NAMESPACE.MEDIA, key - 500_000, async () => 'other-key'),
        getClient().withAdvisoryLock(ADVISORY_LOCK_NAMESPACE.STORAGE, key, async () => 'other-namespace'),
      ]),
    );
    expect(result).toEqual(['other-key', 'other-namespace']);
  });

  it('AC-4: MediaRepository.withMediaLock takes namespace 7002 with the media id, and withStorageLock nests inside it', async (ctx) => {
    if (!live) ctx.skip();
    const key = freshKey();
    const repository = new MediaRepository();

    const out = await repository.withMediaLock(key, async () => {
      const holders = await heldBy(7002, key);
      const nested = await repository.withStorageLock(key, async () => 'nested-ok');
      const busy = await repository.withMediaLock(key, async () => 'never').catch((e) => e);
      return { holders, nested, busy };
    });

    expect(out.holders).toHaveLength(1);
    expect(out.nested).toBe('nested-ok');
    expect(out.busy).toBeInstanceOf(AdvisoryLockBusyError);
    expect(await heldBy(7002, key)).toEqual([]);
  });
});
