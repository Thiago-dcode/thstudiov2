const retrieve = vi.hoisted(() => (vi.fn()));
const list = vi.hoisted(() => (vi.fn()));
const cancel = vi.hoisted(() => (vi.fn()));
vi.mock('@repo/backend-lib/services/payment-service/stripe', () => ({
  stripe: { subscriptions: { retrieve, list, cancel } },
}));
vi.mock('@repo/backend-lib/services/payment-service/paypal', () => ({ paypal: {} }));

import type { Queue } from 'bullmq';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { UserMilestonesService } from '../user-milestones/user-milestones.service';
import { WebhookProcessor } from './webhooks-processor.service';

const stripeSubscription = (status: string, over: Record<string, unknown> = {}) => ({
  id: 'sub_1',
  status,
  customer: 'cus_1',
  cancel_at: null,
  cancel_at_period_end: false,
  default_payment_method: 'pm_1',
  metadata: {},
  items: { data: [{ id: 'si_1', price: { id: 'price_1' }, current_period_start: 1, current_period_end: 2 }] },
  ...over,
});

const PLAN_PRICE = {
  id: 3,
  price: 19.9,
  billing_type: 'YEARLY',
  plan: { id: 2, name: 'Plus', unique_identifier: 'plus' },
};

type Opts = { planPrice?: unknown; existing?: unknown };

/** The real recorder over a repository that behaves like the unique (user_id, key) constraint. */
const build = (opts: Opts = {}) => {
  const lines: any[] = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((line: unknown) => {
      try {
        lines.push(JSON.parse(String(line)));
      } catch {
        /* not a log line */
      }
    });
  }
  const stored = new Map<string, Record<string, unknown>>();
  const repository = {
    record: vi.fn(async (userId: number, key: string, params: Record<string, unknown>) => {
      const id = `${userId}|${key}`;
      if (stored.has(id)) return false;
      stored.set(id, params);
      return true;
    }),
    recordFirstPortfolioPublished: vi.fn(),
    claim: vi.fn(),
  };
  const recorder = new UserMilestonesService(repository as never, consoleRequestService());

  const planSubscriptionService = {
    findActiveSubscription: vi.fn().mockResolvedValue(opts.existing ?? null),
    findLatestSubscription: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({ id: 9, stripe_id: 'sub_1' }),
    update: vi.fn().mockResolvedValue({ id: 9, stripe_id: 'sub_1' }),
    desactivateAllUserSubscriptions: vi.fn().mockResolvedValue(undefined),
  };
  const processor = new WebhookProcessor(
    planSubscriptionService as never,
    { findOneByStripeId: vi.fn().mockResolvedValue(opts.planPrice === undefined ? PLAN_PRICE : opts.planPrice) } as never,
    { findOneByStripeId: vi.fn().mockResolvedValue({ id: 7, stripe_customer_id: 'cus_1' }) } as never,
    {} as never,
    { deleteCached: vi.fn(), deleteManyCached: vi.fn() } as never,
    { log: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }), traceCarrier: () => ({ service: 'api' }) } as never,
    { add: vi.fn() } as unknown as Queue,
    recorder,
  );
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn(), with: () => log };
  const handle = (sub: unknown) =>
    (processor as unknown as { handleSubscriptionUpdate(s: unknown, l: unknown): Promise<void> }).handleSubscriptionUpdate(sub, log);
  return { handle, repository, planSubscriptionService, lines, stored };
};

describe('WebhookProcessor subscription_started milestone (AC-10, AC-11)', () => {
  beforeEach(() => {
    retrieve.mockReset();
    list.mockReset().mockResolvedValue({ data: [] });
    cancel.mockReset().mockResolvedValue({});
  });
  afterEach(() => vi.restoreAllMocks());

  it('AC-10: an active subscription records subscription_started:<sub id> with the EUR params', async () => {
    retrieve.mockResolvedValue(stripeSubscription('active'));
    const { handle, repository } = build();

    await handle(stripeSubscription('active'));

    expect(repository.record).toHaveBeenCalledTimes(1);
    expect(repository.record).toHaveBeenCalledWith(7, 'subscription_started:sub_1', {
      plan_id: 'plus',
      billing_cycle: 'yearly',
      value: 19.9,
      currency: 'EUR',
      is_trial: false,
      transaction_id: 'sub_1',
    });
  });

  it('AC-10: a trialing subscription records it with is_trial true', async () => {
    retrieve.mockResolvedValue(stripeSubscription('trialing'));
    const { handle, repository } = build();

    await handle(stripeSubscription('trialing'));

    expect(repository.record).toHaveBeenCalledTimes(1);
    expect(repository.record.mock.calls[0][2]).toMatchObject({ is_trial: true, currency: 'EUR' });
  });

  it('AC-10: billing_cycle is the lowercase BILLING_TYPE', async () => {
    retrieve.mockResolvedValue(stripeSubscription('active'));
    for (const [type, expected] of [['MONTHLY', 'monthly'], ['QUARTERLY', 'quarterly'], ['LIFETIME', 'lifetime']] as const) {
      const { handle, repository } = build({ planPrice: { ...PLAN_PRICE, billing_type: type } });
      await handle(stripeSubscription('active'));
      expect(repository.record.mock.calls[0][2]).toMatchObject({ billing_cycle: expected });
    }
  });

  it('AC-10: a plan without unique_identifier falls back to "unknown"', async () => {
    retrieve.mockResolvedValue(stripeSubscription('active'));
    const { handle, repository } = build({ planPrice: { ...PLAN_PRICE, plan: { id: 2, unique_identifier: null } } });
    await handle(stripeSubscription('active'));
    expect(repository.record.mock.calls[0][2]).toMatchObject({ plan_id: 'unknown' });
  });

  it.each(['canceled', 'incomplete', 'unpaid', 'past_due'])('AC-10: an inactive (%s) subscription records nothing', async (status) => {
    retrieve.mockResolvedValue(stripeSubscription(status));
    const { handle, repository } = build({ existing: { id: 9, stripe_id: 'sub_1' } });
    await handle(stripeSubscription(status));
    expect(repository.record).not.toHaveBeenCalled();
  });

  it('AC-10: a later `updated` event for the same subscription stores nothing new', async () => {
    retrieve.mockResolvedValue(stripeSubscription('trialing'));
    const { handle, repository, stored, lines } = build({ existing: { id: 9, stripe_id: 'sub_1' } });

    await handle(stripeSubscription('trialing'));
    retrieve.mockResolvedValue(stripeSubscription('active', { cancel_at: 99 }));
    await handle(stripeSubscription('active', { cancel_at: 99 }));

    // Same key both times, so the unique constraint turns the second into a no-op.
    expect(repository.record.mock.calls.map((c) => c[1])).toEqual(['subscription_started:sub_1', 'subscription_started:sub_1']);
    expect(stored.size).toBe(1);
    // The stored row is the first one (trial): the later event never overwrote it.
    expect([...stored.values()][0]).toMatchObject({ is_trial: true });
    // Only the insert logs; the conflict is silent.
    expect(lines.filter((l) => l.message === 'Milestone recorded')).toHaveLength(1);
  });

  it('AC-10: re-subscribing after churn (no active subscription) is a new milestone', async () => {
    const { handle, stored } = build();
    retrieve.mockResolvedValue(stripeSubscription('active'));
    await handle(stripeSubscription('active'));
    retrieve.mockResolvedValue(stripeSubscription('active', { id: 'sub_2' }));
    await handle(stripeSubscription('active', { id: 'sub_2' }));
    expect([...stored.keys()].sort()).toEqual(['7|subscription_started:sub_1', '7|subscription_started:sub_2']);
  });

  it('AC-10: a free → paid start (the active row is the free plan) records subscription_started', async () => {
    retrieve.mockResolvedValue(stripeSubscription('active'));
    const { handle, repository } = build({
      existing: { id: 1, stripe_id: null, plan_price: { price: 0, plan: { id: 1, is_free: true } } },
    });
    await handle(stripeSubscription('active'));
    expect(repository.record).toHaveBeenCalledTimes(1);
    expect(repository.record.mock.calls[0][1]).toBe('subscription_started:sub_1');
  });

  it('AC-10: a plan change (plus → pro) on the same Stripe subscription id stores nothing new', async () => {
    const existing = { id: 9, stripe_id: 'sub_1', plan_price: { price: 9.9, plan: { id: 2, is_free: false } } };
    const { handle, repository, stored } = build({ existing });

    retrieve.mockResolvedValue(stripeSubscription('active'));
    await handle(stripeSubscription('active'));
    // The upgrade swaps the item's price on the same subscription (plan-subscriptions.service).
    const upgraded = stripeSubscription('active', {
      items: { data: [{ id: 'si_1', price: { id: 'price_pro' }, current_period_start: 1, current_period_end: 2 }] },
    });
    retrieve.mockResolvedValue(upgraded);
    await handle(upgraded);

    expect(repository.record.mock.calls.map((c) => c[1])).toEqual(['subscription_started:sub_1', 'subscription_started:sub_1']);
    expect(stored.size).toBe(1);
    // The stored row keeps the first plan's params.
    expect([...stored.values()][0]).toMatchObject({ plan_id: 'plus', value: 19.9 });
  });

  it('AC-11: a throwing repository does not fail the handler, and the duplicate cancellation still runs', async () => {
    retrieve.mockResolvedValue(stripeSubscription('active'));
    list.mockResolvedValue({ data: [{ id: 'sub_1' }, { id: 'sub_old' }] });
    const { handle, repository, planSubscriptionService, lines } = build();
    repository.record.mockRejectedValue(new Error('relation "user_milestones" does not exist'));

    await expect(handle(stripeSubscription('active'))).resolves.toBeUndefined();

    expect(cancel).toHaveBeenCalledWith('sub_old');
    expect(planSubscriptionService.desactivateAllUserSubscriptions).toHaveBeenCalled();
    const warn = lines.filter((l) => l.channel === 'user-milestones');
    expect(warn).toHaveLength(1);
    expect(warn[0]).toMatchObject({
      level: 'WARN',
      operation: 'milestone-record',
      extraInfo: { milestone: 'subscription_started', step: 'stripe-subscription', stripe_subscription_id: 'sub_1', user_id: 7 },
    });
  });

  it('AC-11: a malformed plan price (no billing_type, no plan) still never fails the handler', async () => {
    retrieve.mockResolvedValue(stripeSubscription('active'));
    const { handle } = build({ planPrice: { id: 3, price: 5 } });
    await expect(handle(stripeSubscription('active'))).resolves.toBeUndefined();
  });
});
