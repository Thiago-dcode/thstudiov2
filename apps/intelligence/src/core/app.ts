import { STATUS_CODES } from 'node:http';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { runHealthChecks } from '../lib/health.js';
import { errorDetails, intelligenceLogger } from '../lib/logging.js';
import { requestLog } from '../lib/middleware/request-log.js';
import { v1Routes } from '../v1.routes.js';

const log = intelligenceLogger('intelligence', { operation: 'request-error' });

/** Builds the app without opening a port, so tests can call it with `app.request()`. */
export function createApp() {
  const app = new Hono();

  app.use(requestLog);

  app.get('/health', async (c) => {
    const { healthy, checks } = await runHealthChecks();
    // 503, not 200: a container healthcheck treats any non-ok response as unhealthy.
    return c.json(
      { status: healthy ? 'ok' : 'unhealthy', service: 'intelligence', checks },
      healthy ? 200 : 503,
    );
  });

  app.route('/api/v1', v1Routes);

  app.notFound((c) => c.json({ error: 'Not Found' }, 404));

  app.onError((error, c) => {
    if (error instanceof HTTPException) {
      // A ready-made response carries headers that matter, e.g. WWW-Authenticate from basic-auth.
      if (error.res) return error.getResponse();
      return c.json(
        { error: error.message || STATUS_CODES[error.status] },
        error.status,
      );
    }
    // The detail is logged, never returned to the client.
    log.critical('Unhandled request error', {
      status_code: 500,
      ...errorDetails(error),
    });
    return c.json({ error: 'Internal Server Error' }, 500);
  });

  return app;
}
