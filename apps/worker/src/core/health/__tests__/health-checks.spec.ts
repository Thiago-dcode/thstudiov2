/**
 * Plan AC-55 (AC-31 of the base plan): the worker health `workers` probe is ok only when there is
 * at least one consumer and every one is running; `redis` is the first (media) consumer's `ping`.
 * A stopped thumbnail consumer turns /health into a 503.
 * Postgres is the boundary (getClient is stubbed); the HTTP server is the real node:http server.
 */
const dbQuery = vi.hoisted(() => vi.fn(async () => ({ rows: [{ '?column?': 1 }] })));
vi.mock('@repo/database', () => ({
  getClient: () => ({ query: dbQuery }),
}));

import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { runHealthChecks } from '../health-checks';
import { startHealthServer } from '../health-server';

const consumer = (running = true, ping: () => Promise<void> = async () => undefined) => ({ isRunning: () => running, ping: vi.fn(ping) });

describe('runHealthChecks (AC-55)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    dbQuery.mockResolvedValue({ rows: [{}] });
  });
  afterEach(() => vi.restoreAllMocks());

  it('ok when all five consumers run and the first one pings', async () => {
    await expect(runHealthChecks([consumer(), consumer(), consumer(), consumer(), consumer()])).resolves.toEqual({
      redis: 'ok',
      database: 'ok',
      workers: 'ok',
    });
  });

  it('AC-31: fail when the thumbnail consumer is stopped, even with the others running', async () => {
    const checks = await runHealthChecks([consumer(), consumer(), consumer(), consumer(), consumer(false)]);
    expect(checks).toEqual({ redis: 'ok', database: 'ok', workers: 'fail' });
  });

  it('redis is the first (media) consumer ping, only', async () => {
    const first = consumer();
    const second = consumer();
    await runHealthChecks([first, second]);
    expect(first.ping).toHaveBeenCalledTimes(1);
    expect(second.ping).not.toHaveBeenCalled();
  });

  it('redis fails when the ping rejects, and the detail goes to the console only', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const checks = await runHealthChecks([consumer(true, async () => Promise.reject(new Error('redis connection is "reconnecting"')))]);
    expect(checks).toEqual({ redis: 'fail', database: 'ok', workers: 'ok' });
    expect(error).toHaveBeenCalledWith('[worker] health: redis check failed:', 'redis connection is "reconnecting"');
  });

  it('redis fails on a ping that never settles (3 s bound)', async () => {
    vi.useFakeTimers();
    try {
      const run = runHealthChecks([consumer(true, () => new Promise(() => undefined))]);
      await vi.advanceTimersByTimeAsync(3_001);
      expect((await run).redis).toBe('fail');
    } finally {
      vi.useRealTimers();
    }
  });

  it('no consumers: redis and workers both fail', async () => {
    await expect(runHealthChecks([])).resolves.toEqual({ redis: 'fail', database: 'ok', workers: 'fail' });
  });

  it('database fails when SELECT 1 rejects', async () => {
    dbQuery.mockRejectedValueOnce(new Error('pg down'));
    expect((await runHealthChecks([consumer()])).database).toBe('fail');
    expect(dbQuery).toHaveBeenCalledWith('SELECT 1');
  });
});

describe('/health', () => {
  let server: Server | undefined;
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    dbQuery.mockResolvedValue({ rows: [{}] });
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
    vi.restoreAllMocks();
  });

  const get = async (srv: Server) => {
    await new Promise<void>((resolve) => (srv.listening ? resolve() : srv.once('listening', () => resolve())));
    const { port } = srv.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/health`);
    return { status: res.status, body: (await res.json()) as any };
  };

  it('AC-31: a stopped thumbnail consumer gives 503 with checks.workers === "fail"', async () => {
    server = startHealthServer(0, 'redis://stub', [consumer(), consumer(false)]);
    const { status, body } = await get(server);
    expect(status).toBe(503);
    expect(body.checks.workers).toBe('fail');
    expect(body.status).toBe('unhealthy');
  });

  it('AC-31: everything running gives 200', async () => {
    server = startHealthServer(0, 'redis://stub', [consumer(), consumer()]);
    const { status, body } = await get(server);
    expect(status).toBe(200);
    expect(body).toEqual({ status: 'ok', service: 'worker', checks: { redis: 'ok', database: 'ok', workers: 'ok' } });
  });
  it('answers JSON, and only GET /health: other paths and methods are an empty 404', async () => {
    server = startHealthServer(0, 'redis://stub', [consumer()]);
    await new Promise<void>((resolve) => (server!.listening ? resolve() : server!.once('listening', () => resolve())));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    const ok = await fetch(`${base}/health?probe=1`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toContain('application/json');

    for (const [path, method] of [['/', 'GET'], ['/healthz', 'GET'], ['/health', 'POST']] as const) {
      const res = await fetch(`${base}${path}`, { method });
      expect(res.status).toBe(404);
      expect(await res.text()).toBe('');
    }
  });
});
