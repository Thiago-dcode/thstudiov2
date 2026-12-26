const retrieve = vi.hoisted(() => vi.fn());
vi.mock('@repo/payments/services/payment-service/stripe', () => ({
  stripe: { subscriptions: { retrieve } },
  stripeWebhookSecret: '',
}));
vi.mock('@repo/payments/services/payment-service/paypal', () => ({ paypal: {} }));

import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { JOB_STRIPE_WEBHOOK } from '@repo/common-lib/constants/queues';
import { apiLogger } from 'src/common/services/request.service';
import { runViaAdapter } from 'src/common/testing/memory-messaging';
import { WebhookProcessor } from '../webhooks-processor.service';

/**
 * AC-23: a failing Stripe event is retried by the message service, errors on the attempts that will
 * retry, raises the one critical on the last, and ends failed. Real consumer, in-memory adapter.
 */
const EVENT = {
  id: 'evt_retry',
  type: 'customer.subscription.updated',
  created: 1_800_000_000,
  request: { id: 'req_s' },
  data: {
    object: {
      id: 'sub_1',
      object: 'subscription',
      status: 'active',
      customer: 'cus_1',
      metadata: {},
      items: { data: [{ id: 'si_1', price: { id: 'price_1' }, current_period_start: 1, current_period_end: 2 }] },
    },
  },
};

const build = () => {
  const failing = vi.fn().mockRejectedValue(new Error('db down'));
  retrieve.mockReset().mockRejectedValue(new Error('stripe down'));
  const processor = new WebhookProcessor(
    { findActiveSubscription: failing, findLatestSubscription: failing } as never,
    { findOneByStripeId: failing } as never,
    { findOneByStripeId: failing } as never,
    {} as never,
    {} as never,
    { log: (channel: string) => apiLogger(channel as never), traceCarrier: () => ({}) } as never,
    {} as never,
    { enqueue: vi.fn() } as never,
  );
  return { processor, failing };
};

describe('WebhookProcessor retries on the message service', () => {
  let lines: LogEntry[];
  beforeEach(() => {
    lines = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
  });
  afterEach(() => vi.restoreAllMocks());

  it('retries a failing event up to the attempts given, critical only on the final one, then fails the job', async () => {
    const { processor, failing } = build();

    const outcome = await runViaAdapter(processor, JOB_STRIPE_WEBHOOK, EVENT, { attempts: 3 });

    expect(outcome.state).toBe('failed');
    expect(outcome.attemptsMade).toBe(3);
    expect(retrieve).toHaveBeenCalledTimes(3);
    const retrying = lines.filter((entry) => entry.message === 'Stripe webhook processing failed');
    const permanent = lines.filter((entry) => entry.message === 'Stripe webhook processing failed permanently');
    expect(retrying).toHaveLength(2);
    expect(permanent).toHaveLength(1);
    expect(retrying.every((entry) => (entry.extraInfo as { will_retry?: boolean }).will_retry === true)).toBe(true);
    expect((permanent[0]!.extraInfo as { will_retry?: boolean }).will_retry).toBe(false);
  });

  it('the processor\'s own lines carry Stripe ids only, never the event object', async () => {
    const { processor } = build();
    await runViaAdapter(processor, JOB_STRIPE_WEBHOOK, EVENT, { attempts: 1 });
    const own = lines.filter((entry) => entry.channel === 'webhooks');
    expect(own.length).toBeGreaterThan(0);
    expect(JSON.stringify(own)).not.toContain('si_1');
  });
});
