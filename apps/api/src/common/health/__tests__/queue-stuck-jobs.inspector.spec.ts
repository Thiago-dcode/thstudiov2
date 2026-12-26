const redisStore = new Map<string, string>();
let lockClientAvailable = true;

// Real boundary only: the Redis lock client (cooldown key and failed-job watermark).
vi.mock('../../utils/cron-lock', () => ({
  CRON_LOCK_TTL: { minute: 50_000 },
  getLockClient: async () =>
    lockClientAvailable
      ? {
          get: async (key: string) => redisStore.get(key) ?? null,
          set: async (key: string, value: string, opts?: { condition?: string }) => {
            if (opts?.condition === 'NX' && redisStore.has(key)) return null;
            redisStore.set(key, value);
            return 'OK';
          },
        }
      : null,
  runCronExclusive: async (_name: string, _ttl: number, job: () => Promise<void>) => {
    await job();
    return true;
  },
}));

import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { planSubscriptionsQueue, stripeWebhooksQueue } from '@repo/messaging/queues';
import { createMemoryMessaging, eventually, storedJob } from 'src/common/testing/memory-messaging';
import { failedWatermarkKey, MONITORED_QUEUES, QueueStuckJobsTask, STUCK_AFTER_MS, stuckAlertKey } from '../queue-stuck-jobs.task';

/**
 * Plan AC-29: the stuck-job alert reading the real in-memory `QueueInspector` (adapter-computed
 * `waitingSince` / `dueAt` / `finishedAt`), not a hand-made fake. Jobs are enqueued on the
 * `stripeWebhooksQueue` / `planSubscriptionsQueue` handles with no consumer, so they stay put.
 */
const MIN = 60_000;
const stripeEvent = (id: string) =>
  ({
    id,
    type: 'checkout.session.completed',
    created: 1,
    livemode: false,
    data: { object: { customer_email: 'pii.customer@example.com' } },
  }) as never;

class ClockTask extends QueueStuckJobsTask {
  offsetMs = 0;
  protected now() {
    return Date.now() + this.offsetMs;
  }
}

describe('QueueStuckJobsTask on the in-memory QueueInspector', () => {
  let service: ReturnType<typeof createMemoryMessaging>;
  let lines: LogEntry[];
  let task: ClockTask;

  const health = () => lines.filter((line) => line.channel === 'queue-health');
  const critical = () => health().filter((line) => line.level === 'CRITICAL');

  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined); // no critical-alert sink in specs
    redisStore.clear();
    lockClientAvailable = true;
    service = createMemoryMessaging();
    task = new ClockTask(service.inspector);
    // Watermarks already seeded (not the first run), in the past.
    for (const queue of MONITORED_QUEUES) redisStore.set(failedWatermarkKey(queue.name), String(Date.now() - 10 * MIN));
  });
  afterEach(async () => {
    await service.consumer.close();
    await service.producer.close();
    vi.restoreAllMocks();
  });

  it('AC-29: MONITORED_QUEUES are the stripeWebhooksQueue and planSubscriptionsQueue handles', () => {
    expect(MONITORED_QUEUES).toEqual([stripeWebhooksQueue, planSubscriptionsQueue]);
  });

  it('AC-29: a waiting job older than STUCK_AFTER_MS -> one critical with counts, age, job id and env; no payload', async () => {
    await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', stripeEvent('evt_1'), { jobId: 'stripe-evt_1', priority: 1 });
    task.offsetMs = 3 * MIN;

    await task.run();

    const alerts = critical();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.message).toMatch(/^Queue "stripe-webhooks" has stuck jobs \(.+\)$/);
    expect(alerts[0]).toMatchObject({ operation: 'stuck-jobs', service: 'api' });
    const extra = alerts[0]!.extraInfo as Record<string, any>;
    expect(extra).toMatchObject({
      queue: 'stripe-webhooks',
      job_ids: ['stripe-evt_1'],
      oldest_delayed_overdue_s: null,
      counts: { waiting: 1, delayed: 0, active: 0, failed: 0, completed: 0 },
    });
    expect(extra.oldest_pending_age_s).toBeGreaterThanOrEqual(180);
    expect(extra.oldest_pending_age_s).toBeLessThan(185);
    expect(extra).toHaveProperty('app_env');
    expect(extra).toHaveProperty('app_url');
    expect(JSON.stringify(lines)).not.toContain('pii.customer@example.com');
  });

  it('AC-29: a waiting job younger than STUCK_AFTER_MS writes nothing', async () => {
    await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', stripeEvent('evt_2'), { jobId: 'stripe-evt_2' });
    task.offsetMs = STUCK_AFTER_MS - 5_000;
    await task.run();
    expect(health()).toEqual([]);
  });

  it('AC-29: a delayed job is judged by its adapter dueAt: not yet due -> nothing; 3 min past due -> critical with oldest_delayed_overdue_s', async () => {
    await service.producer.enqueue(planSubscriptionsQueue, 'on-subscription-changes', { id: 1 } as never, {
      jobId: 'plan-subscription-1-1',
      delayMs: 10 * MIN,
    });
    const inspected = await service.inspector.getJob(planSubscriptionsQueue, 'plan-subscription-1-1');
    expect(inspected).toMatchObject({ state: 'delayed', dueAt: expect.any(Number) });

    task.offsetMs = 5 * MIN; // old enough to be "stuck" if aged by enqueue time, but not yet due
    await task.run();
    expect(critical()).toHaveLength(0);

    task.offsetMs = 13 * MIN; // 3 min past due
    await task.run();
    const alerts = critical();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.message).toMatch(/^Queue "plan-subscriptions" has stuck jobs/);
    const extra = alerts[0]!.extraInfo as Record<string, any>;
    expect(extra.job_ids).toEqual(['plan-subscription-1-1']);
    expect(extra.oldest_delayed_overdue_s).toBeGreaterThanOrEqual(179);
    expect(extra.oldest_delayed_overdue_s).toBeLessThan(185);
    expect(extra.counts).toMatchObject({ delayed: 1 });
  });

  it('AC-29: cooldown key held -> warn "Queue still stuck; alert in cooldown", no second critical', async () => {
    await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', stripeEvent('evt_3'), { jobId: 'stripe-evt_3' });
    task.offsetMs = 3 * MIN;

    await task.run();
    await task.run();

    expect(critical()).toHaveLength(1);
    const warns = health().filter((line) => line.level === 'WARN');
    expect(warns).toHaveLength(1);
    expect(warns[0]!.message).toBe('Queue still stuck; alert in cooldown');
    expect(redisStore.has(stuckAlertKey('stripe-webhooks'))).toBe(true);
  });

  it('AC-29: new failed jobs after the watermark -> one critical with id, name, masked reason; watermark advances; no repeat', async () => {
    await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', stripeEvent('evt_f'), { jobId: 'stripe-evt_f' });
    const handle = service.consumer.consume(stripeWebhooksQueue, {
      'stripe-webhook': async () => {
        throw new Error('No such customer: jane.doe@example.com');
      },
    });
    const failed = await eventually(() => {
      const job = storedJob(service, stripeWebhooksQueue.name, 'stripe-evt_f');
      return job?.state === 'failed' ? job : undefined;
    });
    await handle.close();
    lines.length = 0;

    await task.run();

    const alerts = critical().filter((line) => line.message.includes('has new failed jobs'));
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.message).toMatch(/^Queue "stripe-webhooks" has new failed jobs \(.+\)$/);
    const extra = alerts[0]!.extraInfo as Record<string, any>;
    expect(extra).toMatchObject({ queue: 'stripe-webhooks', count: 1 });
    expect(alerts[0]!.operation).toBe('failed-jobs');
    expect(extra.jobs).toHaveLength(1);
    expect(extra.jobs[0]).toMatchObject({ id: 'stripe-evt_f', name: 'stripe-webhook', attempts_made: 1 });
    expect(extra.jobs[0].finished_on).toBe(new Date(failed.finishedAt).toISOString());
    expect(extra.jobs[0].failed_reason).toContain('No such customer');
    const serialized = JSON.stringify(health());
    expect(serialized).not.toContain('jane.doe@example.com');
    expect(serialized).not.toContain('pii.customer@example.com');
    expect(redisStore.get(failedWatermarkKey('stripe-webhooks'))).toBe(String(failed.finishedAt));

    lines.length = 0;
    await task.run();
    expect(critical()).toHaveLength(0);
  });

  it('AC-29: first run (no watermark) only seeds it, even with failed jobs present', async () => {
    redisStore.clear();
    await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', stripeEvent('evt_seed'), { jobId: 'stripe-evt_seed' });
    const handle = service.consumer.consume(stripeWebhooksQueue, {
      'stripe-webhook': async () => {
        throw new Error('boom');
      },
    });
    await eventually(() => storedJob(service, stripeWebhooksQueue.name, 'stripe-evt_seed')?.state === 'failed');
    await handle.close();
    lines.length = 0;

    await task.run();

    expect(critical()).toHaveLength(0);
    expect(Number(redisStore.get(failedWatermarkKey('stripe-webhooks')))).toBeGreaterThan(0);
    expect(Number(redisStore.get(failedWatermarkKey('plan-subscriptions')))).toBeGreaterThan(0);
  });

  it('AC-29: one queue failing to answer logs "Queue health check failed" and does not skip the other', async () => {
    await service.producer.enqueue(planSubscriptionsQueue, 'on-subscription-changes', { id: 2 } as never, { jobId: 'plan-subscription-2-1' });
    const counts = service.inspector.counts.bind(service.inspector);
    vi.spyOn(service.inspector, 'counts').mockImplementation(async (queue) => {
      if (queue.name === 'stripe-webhooks') throw new Error('inspector timeout');
      return counts(queue);
    });
    task.offsetMs = 3 * MIN;

    await expect(task.run()).resolves.toBeUndefined();

    const errors = health().filter((line) => line.message === 'Queue health check failed');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ level: 'ERROR', operation: 'stuck-jobs' });
    expect(errors[0]!.extraInfo).toMatchObject({ queue: 'stripe-webhooks', error_message: 'inspector timeout' });
    expect(critical()).toHaveLength(1);
    expect(critical()[0]!.message).toMatch(/^Queue "plan-subscriptions" has stuck jobs/);
  });

  it('AC-29: never asks the inspector for payloads (no withPayload on any call)', async () => {
    await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', stripeEvent('evt_p'), { jobId: 'stripe-evt_p' });
    const listJobs = vi.spyOn(service.inspector, 'listJobs');
    const getJob = vi.spyOn(service.inspector, 'getJob');
    task.offsetMs = 3 * MIN;

    await task.run();

    expect(listJobs).toHaveBeenCalled();
    for (const call of listJobs.mock.calls) expect(call[2]?.withPayload).toBeFalsy();
    for (const call of getJob.mock.calls) expect(call[2]?.withPayload).toBeFalsy();
    const results = await Promise.all(listJobs.mock.results.map((result) => result.value));
    expect(results.flat().every((job: { payload?: unknown }) => job.payload === undefined)).toBe(true);
  });
});
