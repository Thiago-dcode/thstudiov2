import { withTimeout } from '@repo/backend-lib/utils';
import { getClient } from '@repo/database';
import type { ConsumerHandle } from '@repo/backend-lib/services/message-service';

/** Upper bound for each dependency probe, so a hung connection fails the check instead of stalling it. */
const HEALTH_CHECK_TIMEOUT_MS = 3000;

export type HealthCheck = 'ok' | 'fail';
export type HealthChecks = Record<'redis' | 'database' | 'workers', HealthCheck>;

/** The consumers the worker runs; only their run state and connection are probed. */
export type HealthConsumer = Pick<ConsumerHandle, 'isRunning' | 'ping'>;

/**
 * Probes what the worker actually needs to do its job: the queue connection (where it pulls jobs
 * from), Postgres (where processors write results) and its own consumers still consuming.
 * Failure detail is logged, never returned: this answers probes, it is not a debugging API.
 */
export async function runHealthChecks(consumers: HealthConsumer[]): Promise<HealthChecks> {
    const probe = async (label: string, fn: () => Promise<unknown>): Promise<HealthCheck> => {
        try {
            await withTimeout(fn(), HEALTH_CHECK_TIMEOUT_MS, label);
            return 'ok';
        } catch (error) {
            console.error(`[worker] health: ${label} check failed:`, error instanceof Error ? error.message : error);
            return 'fail';
        }
    };

    const [redis, database, running] = await Promise.all([
        probe('redis', async () => {
            // The first (media) consumer's own connection, not a side channel: `ping` does a real
            // round trip, so a frozen Redis fails it even while the socket reads 'ready'.
            const [first] = consumers;
            if (!first) throw new Error('no consumer to probe');
            await first.ping();
        }),
        probe('database', () => getClient().query('SELECT 1')),
        probe('workers', async () => {
            if (consumers.length === 0 || !consumers.every((consumer) => consumer.isRunning())) {
                throw new Error('a queue consumer is not running');
            }
        }),
    ]);

    return { redis, database, workers: running };
}
