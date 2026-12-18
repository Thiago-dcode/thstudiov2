import { config } from '@repo/common-lib/config';
import { DatabaseConfig } from '@repo/common-lib/types/database';
import { init } from '@repo/database';
import { jobScheduler, queueAdmin } from '@repo/backend-lib/config/messaging';
import type { ConsumerHandle, JobMap, JobScheduler, QueueDefinition } from '@repo/backend-lib/services/message-service';
import { startHealthServer } from '../health/health-server';
import { applyGlobalConcurrency } from '../queue/concurrency';
import { createShutdown, onShutdownSignals } from './shutdown';

/** The queues the app consumes, and how to start their consumers (in that order). */
export type MessageConsumers = { queues: readonly QueueDefinition<JobMap>[]; start: () => ConsumerHandle[] };

/** A schedule the app keeps; upserted at every start (idempotent). */
export type WorkerSchedule = (scheduler: JobScheduler) => Promise<void>;

/**
 * Starts the worker, in order: database, global queue limits, schedules, the consumers, the health
 * server, then the shutdown handlers. Core knows no processor: the consumers and schedules come from
 * the app (`main.ts`), and every port from `@repo/backend-lib/config/messaging`.
 */
export async function bootstrap({
    consumers,
    schedules,
}: {
    consumers: MessageConsumers;
    schedules: readonly WorkerSchedule[];
}) {
    const appConfig = config();
    const redisUrl = appConfig.redis.url;

    if (!redisUrl) {
        throw new Error('REDIS_URL is required to start the worker');
    }

    await init(appConfig.database as DatabaseConfig);

    // Every consumed queue, limit or not: a removed limit must also leave the stored settings.
    await applyGlobalConcurrency(queueAdmin(), consumers.queues);
    for (const schedule of schedules) await schedule(jobScheduler());

    const handles = consumers.start();
    const server = startHealthServer(process.env.WORKER_PORT || 8081, redisUrl, handles);

    onShutdownSignals(createShutdown({ consumers: handles, server }));
}
