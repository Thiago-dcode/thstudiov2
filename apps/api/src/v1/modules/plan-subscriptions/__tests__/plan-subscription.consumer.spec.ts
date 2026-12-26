vi.mock('@repo/payments/services/payment-service/stripe', () => ({ stripe: {}, stripeWebhookSecret: '' }));
vi.mock('@repo/payments/services/payment-service/paypal', () => ({ paypal: {} }));

import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { JOB_ON_SUBSCRIPTION_CHANGES } from '@repo/common-lib/constants/queues';
import { planSubscriptionsQueue } from '@repo/messaging/queues';
import { apiLogger } from 'src/common/services/request.service';
import { createMemoryMessaging, eventually, startQueueConsumer, storedJob } from 'src/common/testing/memory-messaging';
import { PlanSubscriptionProcessor } from '../plan-subscription.processor';

/**
 * AC-25: the plan-subscriptions consumer on the in-memory adapter. The job arrives as enqueued
 * (name, payload shape), is retried while attempts remain, and logs one permanent failure that
 * carries the user id but not the user row.
 */
const PAYLOAD = { id: 7, email: 'victim@example.com', name: 'Ana', surname: 'Lopez', prevPlanId: 2 };

describe('PlanSubscriptionProcessor on the message service', () => {
  let service: ReturnType<typeof createMemoryMessaging>;
  let started: ReturnType<typeof startQueueConsumer>;
  let lines: LogEntry[];
  let findUserActivePlan: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    service = createMemoryMessaging();
    findUserActivePlan = vi.fn().mockResolvedValue(null);
    const processor = new PlanSubscriptionProcessor(
      { log: () => apiLogger('plan-subscriptions') } as never,
      { findUserActivePlan } as never,
      { findOneByUserId: vi.fn() } as never,
      { deleteManyCached: vi.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      {} as never,
      { emit: vi.fn() } as never,
    );
    started = startQueueConsumer(processor, service);
  });
  afterEach(async () => {
    await started.stop();
    await service.producer.close();
    vi.restoreAllMocks();
  });

  it('consumes plan-subscriptions and retries a failing job, ending failed after the attempts given', async () => {
    expect(started.handle()?.queue).toBe('plan-subscriptions');
    const { id } = await service.producer.enqueue(planSubscriptionsQueue, JOB_ON_SUBSCRIPTION_CHANGES, PAYLOAD as never, {
      attempts: 2,
      backoff: { type: 'fixed', delayMs: 5 },
    });

    await eventually(() => storedJob(service, planSubscriptionsQueue.name, id!)?.state === 'failed', 3_000);

    expect(findUserActivePlan).toHaveBeenCalledTimes(2);
    expect(storedJob(service, planSubscriptionsQueue.name, id!).attemptsMade).toBe(2);
  });

  it('the processor\'s own lines carry the user id and never the user row', async () => {
    const { id } = await service.producer.enqueue(planSubscriptionsQueue, JOB_ON_SUBSCRIPTION_CHANGES, PAYLOAD as never);
    await eventually(() => storedJob(service, planSubscriptionsQueue.name, id!)?.state === 'failed', 3_000);

    const own = lines.filter((entry) => entry.channel === 'plan-subscriptions');
    expect(own.length).toBeGreaterThan(0);
    expect(own.some((entry) => (entry.extraInfo as { user_id?: number } | undefined)?.user_id === 7)).toBe(true);
    expect(JSON.stringify(own)).not.toContain('victim@example.com');
  });
});
