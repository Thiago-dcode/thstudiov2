import { withTimeout } from '@repo/backend-lib/utils';
import { Redis } from 'ioredis';
import { errorDetails, intelligenceLogger } from './logging.js';

const log = intelligenceLogger('intelligence', { operation: 'redis' });

/** Redis can accept the connection and never answer: startup must fail then, not wait forever. */
const CONNECT_TIMEOUT_MS = 10_000;

let client: Redis | null = null;

/** Connects the app's Redis client. Rejects when Redis can't be reached. */
export async function initRedis(url: string): Promise<Redis> {
  if (client) return client;

  const redis = new Redis(url, { lazyConnect: true, maxRetriesPerRequest: 3 });
  // ioredis emits an error on every reconnect attempt: log an outage once, not every 2 seconds.
  let down = false;
  redis.on('error', (error) => {
    if (down) return;
    down = true;
    log.error('Redis connection error', errorDetails(error));
  });
  redis.on('ready', () => {
    if (down) log.info('Redis connection restored');
    down = false;
  });

  try {
    await withTimeout(redis.connect(), CONNECT_TIMEOUT_MS, 'redis connect');
  } catch (error) {
    redis.disconnect();
    throw error;
  }
  client = redis;
  return client;
}

export function getRedis(): Redis {
  if (!client) throw new Error('Redis is not initialized');
  return client;
}

export async function closeRedis(): Promise<void> {
  const redis = client;
  client = null;
  await redis?.quit();
}
