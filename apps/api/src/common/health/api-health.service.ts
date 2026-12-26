import { Injectable } from '@nestjs/common';
import type { ConsumerHandle } from '@repo/messaging/services/message-service';
import { ConsumerRegistry } from '../messaging/consumer-registry';
import { apiLogger } from '../services/request.service';
import { withTimeout } from '@repo/backend-lib/utils';
import { getClient } from '@repo/database';
import { getLockClient } from '../utils/cron-lock';
import { ConsumerStatus, failingConsumers } from './consumer-health';

/** Upper bound for each dependency probe, so a hung connection fails the check instead of stalling it. */
export const HEALTH_CHECK_TIMEOUT_MS = 3000;

/** A `PING` round trip: `status` alone stays `ready` while a frozen Redis keeps the socket open. */
async function pingLockClient(): Promise<void> {
  const client = await getLockClient();
  if (!client) throw new Error('redis client unavailable');
  await client.ping();
}

export type HealthCheck = 'ok' | 'fail';
export type ApiHealthChecks = Record<'redis' | 'database' | 'workers', HealthCheck>;
export type ApiHealthResult = { healthy: boolean; checks: ApiHealthChecks };

/**
 * What a replica needs to do its job: Redis, Postgres and every queue consumer it hosts.
 * Same shape as the worker's `/health`: checks are `ok | fail` only. Failure detail (queue names,
 * error messages) goes to the `health` log channel, never into the response.
 */
@Injectable()
export class ApiHealthService {
  private readonly logger = apiLogger('health');

  /** Read at check time, never at bootstrap: every `QueueConsumer` registers itself as it starts. */
  constructor(private readonly registry: ConsumerRegistry) {}

  /** Every consumer this replica hosts (the watchdog closes the healthy ones before exiting). */
  consumerHandles(): readonly ConsumerHandle[] {
    return this.registry.handles();
  }

  /** The consumers that cannot pull jobs right now. Empty when all are fine. */
  async checkConsumers(): Promise<ConsumerStatus[]> {
    const handles = this.registry.handles();
    if (handles.length === 0) {
      return [{ queue: '*', ok: false, reason: 'no queue consumers registered' }];
    }
    return failingConsumers(handles, HEALTH_CHECK_TIMEOUT_MS);
  }

  /** Whether Redis answers, on the process-wide lock client so it does not depend on a worker connection. */
  async pingRedis(): Promise<boolean> {
    try {
      await withTimeout(pingLockClient(), HEALTH_CHECK_TIMEOUT_MS, 'redis');
      return true;
    } catch {
      return false;
    }
  }

  /** Never throws; logs only when a check fails (the worker writes the line, nothing is flushed here). */
  async check(): Promise<ApiHealthResult> {
    const failures: Record<string, unknown> = {};
    const probe = async (label: keyof ApiHealthChecks, fn: () => Promise<unknown>): Promise<HealthCheck> => {
      try {
        await withTimeout(fn(), HEALTH_CHECK_TIMEOUT_MS, label);
        return 'ok';
      } catch (error) {
        failures[label] = error instanceof Error ? error.message : String(error);
        return 'fail';
      }
    };

    const [redis, database, workers] = await Promise.all([
      probe('redis', pingLockClient),
      probe('database', () => getClient().query('SELECT 1')),
      probe('workers', async () => {
        const failing = await this.checkConsumers();
        if (failing.length > 0) {
          failures.consumers = failing.map(({ queue, reason }) => ({ queue, reason }));
          throw new Error(`${failing.length} queue consumer(s) down`);
        }
      }),
    ]);

    const checks: ApiHealthChecks = { redis, database, workers };
    const healthy = Object.values(checks).every((check) => check === 'ok');
    if (!healthy) {
      this.logger.error('API health check failed', { checks, failures, operation: 'health-check' });
    }
    return { healthy, checks };
  }
}
