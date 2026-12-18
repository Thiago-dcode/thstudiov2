import { withTimeout } from '@repo/backend-lib/utils';
import { getClient } from '@repo/database';
import { errorDetails, intelligenceLogger } from './logging.js';
import { getRedis } from './redis.js';

/** Upper bound for each probe, so a hung connection fails the check instead of stalling it. */
const HEALTH_CHECK_TIMEOUT_MS = 3000;

const log = intelligenceLogger('health', { operation: 'health-check' });

type HealthCheck = 'ok' | 'fail';

/** Failure detail is logged, never returned: this answers probes, it is not a debugging API. */
async function probe(
  check: string,
  fn: () => Promise<unknown>,
): Promise<HealthCheck> {
  try {
    await withTimeout(fn(), HEALTH_CHECK_TIMEOUT_MS, check);
    return 'ok';
  } catch (error) {
    log.error('Health check failed', { check, ...errorDetails(error) });
    return 'fail';
  }
}

export async function runHealthChecks() {
  // The probes are async so that a client that was never initialized is a failed check, not a throw.
  const [redis, database] = await Promise.all([
    probe('redis', async () => getRedis().ping()),
    probe('database', async () => getClient().query('SELECT 1')),
  ]);
  return {
    healthy: redis === 'ok' && database === 'ok',
    checks: { redis, database },
  };
}
