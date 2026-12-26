import { Inject, Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { planSubscriptionsQueue, stripeWebhooksQueue } from '@repo/messaging/queues';
import type { InspectedJob, QueueCounts, QueueInspector } from '@repo/messaging/services/message-service';
import { maskEmailAddresses } from '@repo/logging/services/log-service';
import { apiLogger } from '../services/request.service';
import { QUEUE_INSPECTOR } from '../messaging/messaging.tokens';
import { displayHost } from '../utils';
import { CRON_LOCK_TTL, getLockClient, runCronExclusive } from '../utils/cron-lock';

/**
 * Queues whose jobs must never sit unprocessed: a stuck `stripe-webhooks` or `plan-subscriptions`
 * job is a paid subscription not applied.
 */
export const MONITORED_QUEUES = [stripeWebhooksQueue, planSubscriptionsQueue] as const;

/** A pending job older than this, or a delayed job this far past due, means nobody is consuming. */
export const STUCK_AFTER_MS = 120_000;
/** At most one stuck mail per queue in this window, across replicas and ticks. */
export const STUCK_ALERT_COOLDOWN_MS = 30 * 60 * 1000;

/** Jobs read per state. Enough to find the oldest without loading a large backlog. */
const JOB_SAMPLE_SIZE = 50;
/** Job ids listed in an alert. */
const MAX_LISTED_JOBS = 5;
const FAILED_REASON_MAX_LENGTH = 300;

type MonitoredQueue = (typeof MONITORED_QUEUES)[number];

export const stuckAlertKey = (queue: string) => `queue-health:alert:${queue}:stuck`;
export const failedWatermarkKey = (queue: string) => `queue-health:failed-watermark:${queue}`;

/** A waiting job, aged from when it (re)entered the waiting set (computed by the adapter). */
type PendingJob = { id: string; waitingSince: number };
/** A delayed job and when it becomes runnable (computed by the adapter). */
type DelayedJob = { id: string; dueAt: number };

export type QueueSnapshot = {
  queue: string;
  counts: Partial<QueueCounts>;
  pending: PendingJob[];
  delayed: DelayedJob[];
};

export type QueueEvaluation = {
  stuck: boolean;
  /** Age of the oldest pending job, `null` when nothing is pending. */
  oldestPendingAgeMs: number | null;
  /** How far the earliest-due delayed job is past due (0 if not yet due), `null` when none. */
  oldestDelayedOverdueMs: number | null;
  /** Up to `MAX_LISTED_JOBS` ids of the jobs over the threshold, oldest first. */
  stuckJobIds: string[];
};

/** Pure: whether a queue has jobs nobody is picking up. */
export function evaluateQueue(snapshot: QueueSnapshot, now: number): QueueEvaluation {
  const overdue: { id: string; by: number }[] = [];

  let oldestPendingAgeMs: number | null = null;
  for (const job of snapshot.pending) {
    const age = now - job.waitingSince;
    if (oldestPendingAgeMs === null || age > oldestPendingAgeMs) oldestPendingAgeMs = age;
    if (age > STUCK_AFTER_MS) overdue.push({ id: String(job.id), by: age });
  }

  let oldestDelayedOverdueMs: number | null = null;
  for (const job of snapshot.delayed) {
    const pastDue = Math.max(0, now - job.dueAt);
    if (oldestDelayedOverdueMs === null || pastDue > oldestDelayedOverdueMs) oldestDelayedOverdueMs = pastDue;
    if (pastDue > STUCK_AFTER_MS) overdue.push({ id: String(job.id), by: pastDue });
  }

  return {
    stuck: overdue.length > 0,
    oldestPendingAgeMs,
    oldestDelayedOverdueMs,
    stuckJobIds: overdue
      .sort((a, b) => b.by - a.by)
      .slice(0, MAX_LISTED_JOBS)
      .map(({ id }) => id),
  };
}

/** Pure: failed jobs that finished after the watermark, newest first. */
export function newFailedJobs<T extends Pick<InspectedJob, 'finishedAt'>>(failed: T[], watermark: number): T[] {
  return failed
    .filter((job) => (job.finishedAt ?? 0) > watermark)
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
}

const toSeconds = (ms: number | null) => (ms === null ? null : Math.round(ms / 1000));

/**
 * Every minute, on one replica: alerts the admins when a monitored queue has jobs nobody consumes,
 * or new permanently failed jobs. The consumer watchdog restarts a replica whose workers are
 * visibly down; this is the backstop for a consumer that looks fine but no longer pulls jobs.
 *
 * Messages are constant per queue and environment, so the critical-alert dedup works: counts,
 * ages and ids go in extraInfo. Job `data` is never logged: Stripe events carry customer PII.
 */
@Injectable()
export class QueueStuckJobsTask {
  private readonly logger = apiLogger('queue-health');
  private readonly queues = MONITORED_QUEUES;

  constructor(@Inject(QUEUE_INSPECTOR) private readonly inspector: QueueInspector) {}

  /** Seam for specs. */
  protected now(): number {
    return Date.now();
  }

  @Cron(CronExpression.EVERY_MINUTE, { name: 'queue-stuck-jobs', timeZone: 'UTC' })
  async handleQueueStuckJobs(): Promise<void> {
    // No audit lines: a healthy tick writes nothing, instead of three lines a minute.
    await runCronExclusive('queue-stuck-jobs', CRON_LOCK_TTL.minute, () => this.run(), { audit: false });
  }

  /** Never throws: one queue failing to answer does not skip the others. */
  async run(): Promise<void> {
    for (const queue of this.queues) {
      try {
        await this.checkStuck(queue);
        await this.checkFailed(queue);
      } catch (error) {
        this.logger.error('Queue health check failed', {
          queue: queue.name,
          error_message: error instanceof Error ? error.message : String(error),
          operation: 'stuck-jobs',
        });
      }
    }
  }

  private async checkStuck(queue: MonitoredQueue): Promise<void> {
    // No `withPayload`: Stripe events carry customer PII and a job's data is never read here.
    const [counts, pending, delayed] = await Promise.all([
      this.inspector.counts(queue),
      this.inspector.listJobs(queue, 'waiting', { limit: JOB_SAMPLE_SIZE }),
      this.inspector.listJobs(queue, 'delayed', { limit: JOB_SAMPLE_SIZE }),
    ]);
    const snapshot: QueueSnapshot = {
      queue: queue.name,
      counts,
      pending: pending.map((job) => ({ id: job.id, waitingSince: job.waitingSince ?? job.enqueuedAt })),
      delayed: delayed.map((job) => ({ id: job.id, dueAt: job.dueAt ?? job.enqueuedAt })),
    };
    const evaluation = evaluateQueue(snapshot, this.now());
    if (!evaluation.stuck) return;

    const extraInfo = {
      queue: queue.name,
      counts,
      oldest_pending_age_s: toSeconds(evaluation.oldestPendingAgeMs),
      oldest_delayed_overdue_s: toSeconds(evaluation.oldestDelayedOverdueMs),
      job_ids: evaluation.stuckJobIds,
      ...environment(),
    };

    if (await this.inStuckCooldown(queue.name)) {
      this.logger.warn('Queue still stuck; alert in cooldown', { ...extraInfo, operation: 'stuck-jobs' });
      return;
    }
    this.logger.critical(`Queue "${queue.name}" has stuck jobs (${hostLabel()})`, {
      ...extraInfo,
      operation: 'stuck-jobs',
    });
  }

  /**
   * Takes the cooldown key, or reports it is already held. Independent of the critical-alert
   * throttle, which `ERROR_EMAIL_THROTTLE_MINUTES=0` turns off. Fails open: without Redis the
   * alert goes out, and the per-process critical throttle still applies.
   */
  private async inStuckCooldown(queueName: string): Promise<boolean> {
    try {
      const client = await getLockClient();
      if (!client) return false;
      const reply = await client.set(stuckAlertKey(queueName), '1', {
        condition: 'NX',
        expiration: { type: 'PX', value: STUCK_ALERT_COOLDOWN_MS },
      });
      return reply !== 'OK';
    } catch {
      return false;
    }
  }

  /**
   * Alerts once per batch of new permanent failures. The watermark is the newest `finishedOn`
   * already reported; without Redis there is no watermark, so this is skipped rather than
   * re-alerting the same failures every minute.
   */
  private async checkFailed(queue: MonitoredQueue): Promise<void> {
    const client = await getLockClient();
    if (!client) return;

    const key = failedWatermarkKey(queue.name);
    const stored = Number(await client.get(key));
    if (!stored) {
      // First run: the existing failure history is not news.
      await client.set(key, String(this.now()));
      return;
    }

    const failed = await this.inspector.listJobs(queue, 'failed', { limit: JOB_SAMPLE_SIZE });
    const fresh = newFailedJobs(failed, stored);
    if (fresh.length === 0) return;

    await client.set(key, String(fresh[0].finishedAt ?? stored));
    this.logger.critical(
      `Queue "${queue.name}" has new failed jobs (${hostLabel()})`,
      {
        queue: queue.name,
        count: fresh.length,
        jobs: fresh.slice(0, MAX_LISTED_JOBS).map((job) => ({
          id: job.id,
          name: job.name,
          attempts_made: job.attemptsMade,
          finished_on: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
          failed_reason: maskEmailAddresses(String(job.failedReason ?? '')).slice(0, FAILED_REASON_MAX_LENGTH),
        })),
        ...environment(),
        operation: 'failed-jobs',
      },
    );
  }
}

/** `NODE_ENV` is `production` on both droplets; the app URL is what tells prod from dev. */
const environment = () => {
  const app = getConfigValue('app');
  return { app_url: app.url ?? null, app_env: app.env };
};

const hostLabel = () => {
  const app = getConfigValue('app');
  return displayHost(app.url) || app.env;
};
