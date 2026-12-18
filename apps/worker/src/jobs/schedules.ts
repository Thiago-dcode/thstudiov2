import { config } from '@repo/common-lib/config';
import { JOB_DATABASE_BACKUP, JOB_FLUSH_LOGS } from '@repo/common-lib/constants/queues';
import type { JobScheduler } from '@repo/backend-lib/services/message-service';
import { backupQueue, logQueue } from './queues';

/** How often the worker writes the shared log buffer (`logs:pending`) to `storage/logs/<service>/`. */
export const LOG_FLUSH_EVERY_MS = 5_000;

/**
 * `upsertSchedule` is idempotent (keyed by id, stored by the driver), so every worker instance and
 * every restart can call it without duplicating the schedule. Never rename an id: the old schedule
 * would stay stored and the job would run twice. The backup itself no-ops outside production.
 */
export const scheduleDatabaseBackup = (scheduler: JobScheduler) =>
    scheduler.upsertSchedule(
        backupQueue,
        JOB_DATABASE_BACKUP,
        { cron: config().backup.cron, tz: 'UTC' },
        {
            name: JOB_DATABASE_BACKUP,
            options: {
                attempts: 3,
                backoff: { type: 'exponential', delayMs: 5 * 60 * 1000 },
                removeOnComplete: 30,
                removeOnFail: 30,
            },
        },
    );

/**
 * The only flush of the log buffer: every service pushes its lines to one Redis list, and this
 * job (one run per interval across all worker instances) writes them to disk. No retries: the
 * lines stay in the list on failure and the next run takes them.
 */
export const scheduleLogFlush = (scheduler: JobScheduler) =>
    scheduler.upsertSchedule(
        logQueue,
        JOB_FLUSH_LOGS,
        { everyMs: LOG_FLUSH_EVERY_MS },
        {
            name: JOB_FLUSH_LOGS,
            options: { attempts: 1, removeOnComplete: true, removeOnFail: 100 },
        },
    );

/** Every schedule the worker keeps, upserted in this order at startup (`bootstrap`). */
export const workerSchedules = [scheduleDatabaseBackup, scheduleLogFlush] as const;
