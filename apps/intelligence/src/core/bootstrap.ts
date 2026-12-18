import { serve, type ServerType } from '@hono/node-server';
import { logBuffer } from '@repo/backend-lib/config/logging';
import { withTimeout } from '@repo/backend-lib/utils';
import { config } from '@repo/common-lib/config';
import type { DatabaseConfig } from '@repo/common-lib/types/database';
import { requireEnv } from '@repo/common-lib/utils/require-env';
import { getClient, init, killClient } from '@repo/database';
import { createApp } from './app.js';
import { errorDetails, intelligenceLogger } from '../lib/logging.js';
import { closeRedis, initRedis } from '../lib/redis.js';

const DEFAULT_PORT = 8082;

/** Per shutdown step. The three steps together stay under Docker's 10 s stop grace period. */
const SHUTDOWN_STEP_TIMEOUT_MS = 3000;

/** When the server step stops waiting and cuts what is still open, just before its time limit. */
const CUT_CONNECTIONS_AFTER_MS = 2500;

const bootLog = intelligenceLogger('intelligence', { operation: 'bootstrap' });
const shutdownLog = intelligenceLogger('intelligence', {
  operation: 'shutdown',
});

/** Resolves once the port is open; rejects when it can't be (already in use, say). */
const listen = (port: number) =>
  new Promise<ServerType>((resolve, reject) => {
    const server = serve({ fetch: createApp().fetch, port }, () => {
      server.off('error', reject);
      resolve(server);
    });
    server.once('error', reject);
  });

/**
 * Stops taking connections and waits for the requests in flight. `close()` drops idle connections
 * only once, so a keep-alive one whose request finishes later has to be dropped here. One that never
 * sent a request does not count as idle: it is cut at the end, with any request still running.
 */
const closeServer = (server: ServerType) =>
  new Promise<void>((resolve, reject) => {
    const dropIdle = setInterval(() => {
      if ('closeIdleConnections' in server) server.closeIdleConnections();
    }, 50);
    const cutAll = setTimeout(() => {
      if ('closeAllConnections' in server) server.closeAllConnections();
    }, CUT_CONNECTIONS_AFTER_MS);
    server.close((error) => {
      clearInterval(dropIdle);
      clearTimeout(cutAll);
      if (error) reject(error);
      else resolve();
    });
  });

/** Waits for pending log lines before an exit. Never a flush: the worker writes the lines. */
export const settleLogs = () =>
  withTimeout(
    logBuffer.settle(),
    SHUTDOWN_STEP_TIMEOUT_MS,
    'settle logs',
  ).catch((error) =>
    console.error('[intelligence] settling logs failed:', errorDetails(error)),
  );

/** A step that fails or hangs is logged and must not keep the next ones from running. */
const shutdownStep = async (step: string, run: () => Promise<unknown>) => {
  try {
    await withTimeout(run(), SHUTDOWN_STEP_TIMEOUT_MS, step);
  } catch (error) {
    shutdownLog.error('Shutdown step failed', { step, ...errorDetails(error) });
  }
};

function registerShutdown(server: ServerType) {
  let stopping = false;

  const shutdown = async (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    shutdownLog.info('Shutdown started', { signal });
    // The server first: requests in flight still need the database and Redis.
    await shutdownStep('server', () => closeServer(server));
    await Promise.all([
      shutdownStep('database', killClient),
      shutdownStep('redis', closeRedis),
    ]);
    shutdownLog.success('Shutdown finished');
    await settleLogs();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

/** Connects everything the app needs, then opens the port. Rejects if any of it fails. */
export async function bootstrap(): Promise<ServerType> {
  // First: it loads the root `.env` that the variables below are read from.
  const appConfig = config();
  requireEnv('JWT_SECRET'); // Fails here rather than on every v1 request.
  const redisUrl = appConfig.redis.url;
  if (!redisUrl) {
    throw new Error('REDIS_URL is required to start the intelligence app');
  }
  // ioredis reads anything else as a socket path and repeats it, password included, in its errors.
  if (!/^rediss?:\/\//.test(redisUrl)) {
    throw new Error('REDIS_URL must start with redis:// or rediss://');
  }
  const port = Number(process.env.INTELLIGENCE_PORT || DEFAULT_PORT);

  bootLog.info('Bootstrap started', { env: appConfig.app.env, port });

  await init(appConfig.database as DatabaseConfig);
  // `init` only creates the pool. Query once, so a wrong database config fails here.
  await getClient().query('SELECT 1');
  bootLog.info('Database connected');

  await initRedis(redisUrl);
  bootLog.info('Redis connected');

  const server = await listen(port);
  registerShutdown(server);
  bootLog.success('Bootstrap finished', { port });
  // Log lines go to the shared buffer, not the terminal, so say it here too.
  console.log(`[intelligence] listening on http://localhost:${port}`);
  return server;
}
