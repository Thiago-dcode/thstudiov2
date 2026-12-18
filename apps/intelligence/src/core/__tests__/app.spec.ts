import { HTTPException } from 'hono/http-exception';
import { logBuffer, type LogEntry } from '@repo/backend-lib/config/logging';
import { createApp } from '../app.js';
import { runHealthChecks } from '../../lib/health.js';
import { authHeaders, TEST_JWT_SECRET } from '../../__tests__/auth-token.js';

vi.mock('../../lib/health.js', () => ({ runHealthChecks: vi.fn() }));
vi.mock('@repo/database/repositories/user-sessions', () => ({
  UserSessionsRepository: class {
    hasActiveSession = async () => true;
  },
}));

let lines: LogEntry[];
beforeEach(() => {
  lines = [];
  vi.stubEnv('JWT_SECRET', TEST_JWT_SECRET);
  vi.spyOn(logBuffer, 'add').mockImplementation((_context, entry) => {
    lines.push(entry);
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('app', () => {
  it('reports healthy on GET /health, without an access line', async () => {
    const checks = { redis: 'ok', database: 'ok' } as const;
    vi.mocked(runHealthChecks).mockResolvedValue({ healthy: true, checks });

    const res = await createApp().request('/health');

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: 'ok',
      service: 'intelligence',
      checks,
    });
    expect(lines).toEqual([]);
  });

  it('answers 503 on GET /health when a dependency is down, and logs the access', async () => {
    const checks = { redis: 'fail', database: 'ok' } as const;
    vi.mocked(runHealthChecks).mockResolvedValue({ healthy: false, checks });

    const res = await createApp().request('/health');

    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ status: 'unhealthy', checks });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ level: 'ERROR', status_code: 503 });
  });

  it('answers unknown routes with a JSON 404', async () => {
    const res = await createApp().request('/nope');

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Not Found' });
  });

  it('keeps the status and message of an HTTPException', async () => {
    const app = createApp();
    app.get('/teapot', () => {
      throw new HTTPException(418, { message: 'short and stout' });
    });

    const res = await app.request('/teapot');

    expect(res.status).toBe(418);
    expect(await res.json()).toEqual({ error: 'short and stout' });
  });

  it('falls back to the status text when an HTTPException has no message', async () => {
    const app = createApp();
    app.get('/private', () => {
      throw new HTTPException(403);
    });

    const res = await app.request('/private');

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Forbidden' });
  });

  it('passes through the response carried by an HTTPException', async () => {
    const app = createApp();
    app.get('/private', () => {
      const res = new Response('Unauthorized', {
        status: 401,
        headers: { 'WWW-Authenticate': 'Basic' },
      });
      throw new HTTPException(401, { res });
    });

    const res = await app.request('/private');

    expect(res.status).toBe(401);
    expect(res.headers.get('WWW-Authenticate')).toBe('Basic');
  });

  it('logs an unexpected error as critical and hides its message from the client', async () => {
    const app = createApp();
    app.get('/boom', () => {
      throw new Error('secret detail');
    });

    const res = await app.request('/boom');

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Internal Server Error' });
    expect(lines.map((line) => [line.level, line.operation])).toEqual([
      ['CRITICAL', 'request-error'],
      ['ERROR', 'access'],
    ]);
    expect(lines[0]!.extraInfo).toMatchObject({
      error_message: 'secret detail',
    });
  });

  it('logs the route pattern, never the URL, under one trace id per request', async () => {
    const app = createApp();
    app.get('/things/:token', () => {
      throw new Error('boom');
    });

    await app.request('/things/s3cret?code=hidden');
    await app.request('/things/s3cret');

    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatchObject({
      service: 'intelligence',
      message: 'GET /things/:token 500',
      request: { method: 'GET', route: '/things/:token' },
    });
    expect(
      JSON.stringify(
        lines.map(({ message, request }) => ({ message, request })),
      ),
    ).not.toMatch(/s3cret|hidden/);
    expect(lines[0]!.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(lines[1]!.id).toBe(lines[0]!.id);
    expect(lines[2]!.id).not.toBe(lines[0]!.id);
  });

  it('logs the full pattern of a v1 route, and an unmatched request without its path', async () => {
    await createApp().request('/api/v1/portfolios/p1', {
      headers: await authHeaders(),
    });
    await createApp().request('/nope');

    expect(lines.map((line) => line.message)).toEqual([
      'GET /api/v1/portfolios/:id 501',
      'GET unmatched 404',
    ]);
    expect(lines[1]).toMatchObject({ level: 'WARN', request: { route: null } });
  });
});
