const stripeFake = vi.hoisted(() => ({ constructEvent: vi.fn(), retrieve: vi.fn(), list: vi.fn(), cancel: vi.fn() }));
vi.mock('@repo/payments/services/payment-service/stripe', () => ({
  stripe: {
    webhooks: { constructEvent: stripeFake.constructEvent },
    subscriptions: { retrieve: stripeFake.retrieve, list: stripeFake.list, cancel: stripeFake.cancel },
  },
  stripeWebhookSecret: 'whsec_SECRET',
}));
vi.mock('@repo/payments/services/payment-service/paypal', () => ({ paypal: {} }));

import { BadRequestException } from '@nestjs/common';
import { CACHE_KEY_ACTIVE_PLAN, CACHE_KEY_ACTIVE_SUBSCRIPTION } from '@repo/common-lib/constants/cache';
import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { planSubscriptionsQueue, stripeWebhooksQueue } from '@repo/messaging/queues';
import { RequestService } from 'src/common/services/request.service';
import { requestStorage, runWithTraceId } from 'src/common/services/request-storage';
import { createMemoryMessaging, eventually, startQueueConsumer, storedJob } from 'src/common/testing/memory-messaging';
import { WebhookProcessor } from '../webhooks-processor.service';
import { WebhooksController } from '../webhooks.controller';

/**
 * Plan AC-21 / AC-22 / AC-24: what the payments path stores on its two queues. Real producer,
 * inspector and consumer over the in-memory adapter; only Stripe and the domain services are fakes.
 */
const CREATED = 1_800_000_000;
const JOB_ID = 'stripe-evt_1';
const RAW = Buffer.from('{"raw":"SECRETRAWBODY"}');

const subscription = (metadata: Record<string, string> = {}) => ({
  id: 'sub_1',
  object: 'subscription',
  status: 'active',
  customer: 'cus_1',
  cancel_at: null,
  cancel_at_period_end: false,
  default_payment_method: 'pm_1',
  metadata,
  items: { data: [{ id: 'si_1', price: { id: 'price_1' }, current_period_start: 1, current_period_end: 2 }] },
});
const eventOf = (type: string, object: object) =>
  ({ id: 'evt_1', type, created: CREATED, livemode: false, request: { id: 'req_s' }, data: { object } }) as never;

const USER = { id: 7, stripe_customer_id: 'cus_1', email: 'victim@example.com', name: 'Ana' };
const PREVIOUS = { id: 9, user_id: 7, stripe_id: 'sub_1', plan_price: { plan: { id: 2, name: 'Pro', base_price: 15 } } };

describe('payments path on the message service', () => {
  let service: ReturnType<typeof createMemoryMessaging>;
  let lines: LogEntry[];
  let release: () => void;

  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined); // no critical-alert sink in specs
    Object.values(stripeFake).forEach((fn) => fn.mockReset());
    stripeFake.list.mockResolvedValue({ data: [] });
    service = createMemoryMessaging();
    release = () => undefined;
  });
  afterEach(async () => {
    release();
    await service.consumer.close();
    await service.producer.close();
    vi.restoreAllMocks();
  });

  const deliver = (signature = 't=1,v1=SECRETSIGNATURE') => {
    const controller = new WebhooksController(service.producer, service.inspector);
    return runWithTraceId('HTTP-1', () => controller.stripe(signature, { rawBody: RAW }));
  };

  it('AC-21: stores the verified event as stripe-webhook with the exact id, options and trace carrier', async () => {
    const event = eventOf('customer.subscription.updated', subscription());
    stripeFake.constructEvent.mockReturnValue(event);

    await expect(deliver()).resolves.toEqual({ received: true });

    const job = storedJob(service, 'stripe-webhooks', JOB_ID);
    expect(job).toMatchObject({ id: JOB_ID, name: 'stripe-webhook' });
    expect(job.data).toEqual(event);
    const { telemetry, ...opts } = job.opts;
    // toEqual, not toMatchObject: an extra option would change what old replicas read too.
    expect(opts).toEqual({
      jobId: JOB_ID,
      priority: 1,
      attempts: 5,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true,
      removeOnFail: 5000,
    });
    expect(JSON.parse(telemetry.metadata).id).toBe('HTTP-1');
  });

  it.each(['waiting', 'delayed', 'active', 'failed'] as const)(
    'AC-22: a second delivery while the first job is %s enqueues nothing and logs the duplicate',
    async (state) => {
      const event = eventOf('invoice.paid', { id: 'in_1', object: 'invoice' });
      stripeFake.constructEvent.mockReturnValue(event);
      if (state === 'delayed') {
        await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', event, { jobId: JOB_ID, delayMs: 60_000 });
      } else {
        await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', event, { jobId: JOB_ID });
      }
      if (state === 'active' || state === 'failed') {
        const hold = new Promise<void>((resolve) => (release = resolve));
        service.consumer.consume(stripeWebhooksQueue, {
          'stripe-webhook': async () => {
            if (state === 'failed') throw new Error('boom');
            await hold;
          },
        });
      }
      await eventually(() => storedJob(service, 'stripe-webhooks', JOB_ID)?.state === state);
      const enqueue = vi.spyOn(service.producer, 'enqueue');

      await expect(deliver()).resolves.toEqual({ received: true });

      expect(enqueue).not.toHaveBeenCalled();
      expect(storedJob(service, 'stripe-webhooks', JOB_ID).state).toBe(state);
      const duplicate = lines.filter((line) => line.message === 'Stripe webhook duplicate ignored');
      expect(duplicate).toHaveLength(1);
      expect(duplicate[0]!.extraInfo).toMatchObject({ reason: 'already_queued', job_id: JOB_ID });
    },
  );

  it('AC-22: a bad signature is a 400 that enqueues nothing and logs no secret or raw body', async () => {
    stripeFake.constructEvent.mockImplementation(() => {
      throw new Error('No signatures found');
    });
    await expect(deliver()).rejects.toBeInstanceOf(BadRequestException);
    expect((await service.inspector.counts(stripeWebhooksQueue)).waiting).toBe(0);
    expect(JSON.stringify(lines)).not.toMatch(/SECRET/);
  });

  /** The real processor over fakes; `deleteManyCached` is given per test. */
  const runProcessor = async (event: never, deleteManyCached: () => Promise<unknown>) => {
    const invalidate = vi.fn(deleteManyCached);
    const processor = new WebhookProcessor(
      {
        findActiveSubscription: vi.fn().mockResolvedValue(PREVIOUS),
        update: vi.fn().mockResolvedValue({ id: 9, user_id: 7, stripe_id: 'sub_1' }),
        desactivateAllUserSubscriptions: vi.fn().mockResolvedValue(undefined),
        setFreeSubscription: vi.fn().mockResolvedValue({ id: 11 }),
      } as never,
      { findOneByStripeId: vi.fn().mockResolvedValue({ id: 3, price: 10 }) } as never,
      { findOneByStripeId: vi.fn().mockResolvedValue(USER) } as never,
      {} as never,
      { deleteManyCached: invalidate } as never,
      new RequestService(requestStorage),
      { recordSubscriptionStarted: vi.fn().mockResolvedValue(false) } as never,
      service.producer,
    );
    startQueueConsumer(processor, service);
    const { id } = await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', event, { trace: { id: 'JOB-TRACE' } });
    await eventually(() => ['completed', 'failed'].includes(storedJob(service, 'stripe-webhooks', id!)?.state), 4_000);
    expect(storedJob(service, 'stripe-webhooks', id!)).toMatchObject({ state: 'completed' });
    return invalidate;
  };

  const expectPlanJob = async (traceId: string) => {
    const [found, ...others] = await service.inspector.listJobs(planSubscriptionsQueue, 'waiting', { withPayload: true });
    expect(others).toEqual([]);
    expect(found!.name).toBe('on-subscription-changes');
    expect(found!.payload).toEqual({ ...USER, prevPlanId: 2, prevPlanName: 'Pro', prevPlanBasePrice: 15 });
    const { telemetry, ...opts } = storedJob(service, 'plan-subscriptions', found!.id).opts;
    expect(opts).toEqual({
      jobId: expect.stringMatching(/^plan-subscription-7-\d{13}$/),
      priority: 10,
      attempts: 3,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true,
      removeOnFail: 5000,
    });
    expect(JSON.parse(telemetry.metadata).id).toBe(traceId);
  };
  const cacheKeys = [CACHE_KEY_ACTIVE_SUBSCRIPTION(7), CACHE_KEY_ACTIVE_PLAN(7)];

  it('AC-24: subscription.updated enqueues on-subscription-changes with the exact options, concurrently with the cache invalidation', async () => {
    stripeFake.retrieve.mockResolvedValue(subscription());
    // Settles only once the job is stored: run one after the other, this would time out.
    const invalidate = await runProcessor(eventOf('customer.subscription.updated', subscription()), () =>
      eventually(() => (service.producer as any).store.jobsOf('plan-subscriptions').length === 1),
    );
    expect(invalidate).toHaveBeenCalledWith(cacheKeys);
    await expectPlanJob('JOB-TRACE');
  });

  it('AC-24: subscription.deleted enqueues the same job and invalidates the cache', async () => {
    const invalidate = await runProcessor(eventOf('customer.subscription.deleted', subscription()), async () => undefined);
    expect(invalidate).toHaveBeenCalledWith(cacheKeys);
    await expectPlanJob('JOB-TRACE');
  });

  it('AC-23: a fresh event trace id wins over the job trace for the processor lines and the next job', async () => {
    const sub = subscription({ requestId: 'EVENT-TRACE', requestAt: String(CREATED - 5) });
    stripeFake.retrieve.mockResolvedValue(sub);
    await runProcessor(eventOf('customer.subscription.updated', sub), async () => undefined);

    const synced = lines.filter((line) => line.message === 'Subscription synced from Stripe');
    expect(synced.map((line) => line.id)).toEqual(['EVENT-TRACE']);
    expect(lines.find((line) => line.message === 'Job completed')!.id).toBe('JOB-TRACE');
    await expectPlanJob('EVENT-TRACE');
  });
});
