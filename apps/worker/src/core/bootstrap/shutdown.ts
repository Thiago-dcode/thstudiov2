import type { Server } from 'node:http';
import { logBuffer } from '@repo/backend-lib/config/logging';
import { closeMessaging } from '@repo/backend-lib/config/messaging';
import type { ConsumerHandle } from '@repo/backend-lib/services/message-service';
import { withTimeout } from '@repo/backend-lib/utils';
import { killClient } from '@repo/database';

/**
 * Shutdown has to finish before Docker's stop grace period (10 s by default; compose sets none for
 * the worker) ends in a SIGKILL. Each step below is bounded so their sum stays under the budget, and
 * a watchdog exits at the budget whatever is still hanging. Steps, in order:
 *
 * - consumers: running jobs get this long to finish. A job still running after it is abandoned and
 *   redelivered once its lock expires, which is what the SIGKILL did before. With Redis unreachable
 *   BullMQ's close never returns, so without this bound the exit never came.
 * - messaging: closes the producer, scheduler and admin connections.
 * - logs: settles the log buffer, so a stuck push can't hold the exit.
 */
export const CONSUMERS_CLOSE_TIMEOUT_MS = 2_500;
export const MESSAGING_CLOSE_TIMEOUT_MS = 1_000;
export const SETTLE_LOGS_TIMEOUT_MS = 5_000;

/** Above the bounded steps (8.5 s) and under Docker's default 10 s grace period. */
const DEFAULT_SHUTDOWN_BUDGET_MS = 9_500;

/**
 * The watchdog's budget: `WORKER_SHUTDOWN_TIMEOUT_MS`, else the default. Raise it together with the
 * container's `stop_grace_period`, and keep it under that. Anything but a positive whole number
 * falls back to the default.
 */
export function shutdownBudgetMs(env: NodeJS.ProcessEnv = process.env): number {
    const value = Number(env.WORKER_SHUTDOWN_TIMEOUT_MS);
    return Number.isInteger(value) && value > 0 ? value : DEFAULT_SHUTDOWN_BUDGET_MS;
}

const reason = (error: unknown) => (error instanceof Error ? error.message : error);

/**
 * The graceful exit, in order: the consumers finish their running jobs, the message service closes
 * (consumer, producer the processors enqueued through, scheduler, admin), the log buffer settles,
 * the database pool closes, the health server stops, the process exits with 0. If the whole thing
 * outlives the budget, the watchdog exits with 1. A second signal while shutting down joins the
 * first shutdown instead of starting another.
 */
export function createShutdown({
    consumers,
    server,
    budgetMs = shutdownBudgetMs(),
}: {
    consumers: Pick<ConsumerHandle, 'close'>[];
    server: Server;
    budgetMs?: number;
}) {
    let running: Promise<void> | undefined;

    async function run() {
        console.log('[worker] shutting down...');
        // Never keeps the process alive on its own; it only fires if a step below is still hanging.
        const watchdog = setTimeout(() => {
            console.error(`[worker] shutdown exceeded ${budgetMs}ms; exiting now`);
            process.exit(1);
        }, budgetMs);
        watchdog.unref();

        await withTimeout(
            Promise.all(consumers.map((consumer) => consumer.close())),
            CONSUMERS_CLOSE_TIMEOUT_MS,
            'close consumers',
        ).catch((error) => console.error('[worker] closing consumers failed:', reason(error)));
        await withTimeout(closeMessaging(), MESSAGING_CLOSE_TIMEOUT_MS, 'close messaging').catch((error) =>
            console.error('[worker] closing messaging failed:', reason(error)),
        );
        // Never a flush: the lines stay in Redis for the next scheduled run (on any instance).
        await withTimeout(logBuffer.settle(), SETTLE_LOGS_TIMEOUT_MS, 'settle logs').catch((error) =>
            console.error('[worker] settling logs failed:', reason(error)),
        );
        await killClient().catch((error) => console.error('[worker] closing the database failed:', reason(error)));
        server.close();
        clearTimeout(watchdog);
        process.exit(0);
    }

    return function shutdown(): Promise<void> {
        // Only while one is in flight: a real process never gets past `process.exit`.
        running ??= run().finally(() => {
            running = undefined;
        });
        return running;
    };
}

/** Runs `shutdown` on SIGTERM (docker stop) and SIGINT (Ctrl+C). */
export function onShutdownSignals(shutdown: () => Promise<void>) {
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
}
