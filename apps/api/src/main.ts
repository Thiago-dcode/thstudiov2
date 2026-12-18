import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { AppModule } from './app.module';
import { checkPortOrGetNext, withTimeout } from '@repo/backend-lib/utils';
import { init } from '@repo/database';
import { useContainer } from 'class-validator';
import { spawn } from 'child_process';
import { API_ERROR_CHANNEL, logBuffer, setLogProcessService } from '@repo/logging/config/logging';
import { installCriticalAlertMail } from '@repo/backend-lib/utils/critical-alert-mail';
import { closeMessaging } from '@repo/messaging/config/messaging';
import { RedisIoAdapter } from './common/adapters/redis-io.adapter';
import { ApiHealthService } from './common/health/api-health.service';
import { apiLogger } from './common/services/request.service';

// Before anything logs: every line of this process, backend-lib's own included, goes under `api/`.
// The service is read per line, so loggers built at import time pick it up too.
setLogProcessService('api');
installCriticalAlertMail();

/** Upper bound for settling the log buffer on shutdown, so a stuck push can't hold the exit. */
const SETTLE_LOGS_TIMEOUT_MS = 5000;

const bootstrapLogger = apiLogger('api.bootstrap');

/** Fatal process errors only — same channel as HTTP errors in ResponseExceptionFilter. */
const fatalErrorLogger = apiLogger(API_ERROR_CHANNEL);

function serializeError(error: unknown) {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { message: typeof error === 'string' ? error : JSON.stringify(error) };
}

process.on('uncaughtException', (error: Error) => {
  fatalErrorLogger.critical('💥 Uncaught Exception:', { operation: 'uncaught-exception', ...serializeError(error) });
  console.error('💥 Uncaught Exception:', error);
});

process.on('unhandledRejection', (reason: unknown) => {
  fatalErrorLogger.critical('💥 Unhandled Rejection:', { operation: 'unhandled-rejection', ...serializeError(reason) });
  console.error('💥 Unhandled Rejection:', reason);
});

function logStripeCliOutput(msg: string, stream: 'stdout' | 'stderr') {
  if (!msg) return;

  const isRoutineStderr =
    stream === 'stderr' &&
    (/^Getting ready/i.test(msg) ||
      /^Ready!/i.test(msg) ||
      /^-->/.test(msg) ||
      /^<--/.test(msg));

  if (stream === 'stdout' || isRoutineStderr) {
    bootstrapLogger.info(`Stripe CLI ${stream}`, { msg });
    return;
  }

  bootstrapLogger.warn(`Stripe CLI ${stream}`, { msg });
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    rawBody: true,
  });
  const configService = app.get(ConfigService);
  const port = await checkPortOrGetNext(configService.get('api.port') || 8080);
  useContainer(app.select(AppModule), { fallbackOnErrors: true });

  // Startup config for debugging (no secrets).
  bootstrapLogger.info('Starting API bootstrap', {
    env: configService.get('app.env'),
    port,
    apiV1Url: configService.get('api.v1Url'),
    allowedOrigins: configService.get('app.allowedOrigins'),
  });

  await init({
    client: configService.get('database.client'),
    host: configService.get('database.host'),
    port: configService.get('database.port'),
    username: configService.get('database.username'),
    password: configService.get('database.password'),
    database: configService.get('database.database'),
  });
  // WebSocket pub/sub backplane. Required whenever more than one API replica runs:
  // a socket lives in one replica's memory, but the notification job that triggers an
  // emit is consumed by whichever replica BullMQ hands it to. Without this, emits from
  // the "wrong" replica are silently dropped. See common/adapters/redis-io.adapter.ts.
  const redisUrl = configService.get<string>('redis.url');
  if (redisUrl) {
    const redisIoAdapter = new RedisIoAdapter(app, redisUrl);
    await redisIoAdapter.connectToRedis();
    app.useWebSocketAdapter(redisIoAdapter);

    // Close the two Redis connections on container stop. Deliberately NOT using
    // app.enableShutdownHooks(): that changes Nest's lifecycle globally (every
    // onModuleDestroy / onApplicationShutdown starts firing on signals, which would
    // alter how the BullMQ processors in this app shut down). A targeted handler keeps
    // the blast radius to this adapter.
    //
    // The explicit process.exit() is required, not tidiness: installing a SIGTERM or
    // SIGINT listener REMOVES Node's default termination behaviour, so without it the
    // process would run the cleanup and then sit there ignoring the signal until Docker
    // gave up on the stop grace period and SIGKILLed it — turning every deploy into a
    // forced kill of both API replicas. This was verified on linux/node:22.
    for (const signal of ['SIGTERM', 'SIGINT'] as const) {
      process.once(signal, () => {
        void redisIoAdapter
          .disconnectFromRedis()
          // The shared message producer (cover-change jobs) holds its own Redis connections.
          .then(() => closeMessaging())
          // Never a flush: the worker writes the lines. Settle so in-flight pushes and the
          // critical mail land before exit.
          .then(() => withTimeout(logBuffer.settle(), SETTLE_LOGS_TIMEOUT_MS, 'settle logs'))
          .catch((error) => console.error('Shutdown cleanup failed:', error))
          .finally(() => process.exit(0));
      });
    }

    bootstrapLogger.info('WebSocket Redis adapter: enabled');
  } else {
    // Single-process local runs still work on the default in-memory adapter.
    bootstrapLogger.warn(
      'WebSocket Redis adapter: DISABLED (REDIS_URL unset) — safe only with a single API instance',
    );
  }

  //CORS
  app.enableCors({
    origin: configService.get('app.allowedOrigins'),
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  });
  const ENVIRONMENT = configService.get('app.env')

  // Bracket array params (e.g. categories[]=1&categories[]=2 from queryParamBuilder) require
  // the extended parser; the default "simple" parser leaves the key as literal "categories[]".
  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.set('query parser', 'extended');

  // We sit behind exactly one reverse proxy (nginx). Without this, `req.ip` is the
  // nginx container IP for *every* request, which collapses ThrottlerGuard into a
  // single global bucket — one attacker could exhaust the login limit for all users.
  // `1` (not `true`) so only the last hop is trusted and X-Forwarded-For cannot be
  // spoofed by prepending entries.
  expressApp.set('trust proxy', 1);

  expressApp.get('/', (_, res) => {
    res.json({ status: 'ok' });
  });

  // The docker healthcheck. Internal only: nginx proxies /api/v1/, /socket.io/ and `= /`, and
  // answers 444 for everything else. Detail is logged on the `health` channel, never returned.
  const healthService = app.get(ApiHealthService);
  expressApp.get('/health', async (_, res) => {
    try {
      const { healthy, checks } = await healthService.check();
      // 503, not 200: the compose healthcheck treats any non-ok response as unhealthy.
      res.status(healthy ? 200 : 503).json({ status: healthy ? 'ok' : 'unhealthy', service: 'api', checks });
    } catch {
      res.status(503).json({ status: 'unhealthy', service: 'api' });
    }
  });

  await app.listen(port, () => {
    console.log(`🚀 ENVIRONMENT: ${ENVIRONMENT} API is running on port http://localhost:${port}`);

    // Only forward Stripe webhooks via the Stripe CLI when running locally.
    // On deployed dev/staging/prod servers the `stripe` CLI is not installed.
    if (configService.get('app.env') === 'local') {
      const forwardToUrl = `${configService.get('api.v1Url')}/webhooks/stripe`;
      bootstrapLogger.info('Stripe CLI listener: starting', { forwardToUrl });

      // Stripe CLI >= 1.5x refuses to listen without an explicit event set;
      // `--all-snapshot` restores the old "forward every v1 event" default.
      const stripeArgs = ['listen', '--all-snapshot', '--forward-to', forwardToUrl];
      bootstrapLogger.info('Stripe CLI listener: spawn args', { stripeArgs });

      const stripeProcess = spawn('stripe', stripeArgs, {
        shell: true,
        env: process.env,
      });

      stripeProcess.stdout.on('data', (data: Buffer) => {
        logStripeCliOutput(data.toString().trim(), 'stdout');
      });

      stripeProcess.stderr.on('data', (data: Buffer) => {
        logStripeCliOutput(data.toString().trim(), 'stderr');
      });

      stripeProcess.on('error', (err) => {
        bootstrapLogger.error('Stripe CLI listener: failed to start', { err: String(err) });
        console.error('Failed to start Stripe listener:', err);
      });

      stripeProcess.on('close', (code, signal) => {
        if (code !== 0 && code !== null) {
          bootstrapLogger.error('Stripe CLI listener: exited with error', { code, signal });
        } else {
          bootstrapLogger.info('Stripe CLI listener: exited', { code, signal });
        }
        console.log(`Stripe CLI listener exited (code=${code}, signal=${signal})`);
      });

      bootstrapLogger.info('Stripe CLI listener: spawned', { pid: stripeProcess.pid });
    } else {
      bootstrapLogger.info('Stripe CLI listener: skipped (non-local env)', {
        env: configService.get('app.env'),
      });
      console.log('SKIP STRIPE SPIN UP');
    }
  });
}

void bootstrap();
