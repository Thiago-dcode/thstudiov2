import { randomUUID } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { matchedRoutes } from 'hono/route';
import { intelligenceLogger, withLogTrace } from '../logging.js';
import type { AuthEnv } from './auth.js';

const log = intelligenceLogger('intelligence', { operation: 'access' });

/** Polled by health checks: a successful request here writes no access line. */
const QUIET_PATHS = new Set(['/health']);

/** `user` is optional here: public and rejected requests never get one. */
type RequestLogEnv = { Variables: Partial<AuthEnv['Variables']> };

/** Gives each request its own trace id and writes one access line when it finishes. */
export const requestLog: MiddlewareHandler<RequestLogEnv> = async (c, next) => {
  const startedAt = performance.now();
  const { method } = c.req;
  // The pattern, never the URL: a path or query string can carry ids and tokens. Middleware is
  // registered for every method ("ALL"), so the first route with a real one is the handler.
  const route =
    matchedRoutes(c).find((matched) => matched.method !== 'ALL')?.path ?? null;

  await withLogTrace(
    {
      traceId: randomUUID(),
      context: () => ({ method, route, user_id: c.get('user')?.id ?? null }),
    },
    async () => {
      await next();

      const status_code = c.res.status;
      if (status_code < 400 && QUIET_PATHS.has(c.req.path)) return;
      const level =
        status_code >= 500 ? 'error' : status_code >= 400 ? 'warn' : 'info';
      log[level](`${method} ${route ?? 'unmatched'} ${status_code}`, {
        status_code,
        duration_ms: Math.round(performance.now() - startedAt),
      });
    },
  );
};
