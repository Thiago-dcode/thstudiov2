const retrieve = vi.hoisted(() => (vi.fn()));
const list = vi.hoisted(() => (vi.fn().mockResolvedValue({ data: [] })));
vi.mock('@repo/backend-lib/services/payment-service/stripe', () => ({
  stripe: { subscriptions: { retrieve, list, cancel: vi.fn() } },
}));
vi.mock('@repo/backend-lib/services/payment-service/paypal', () => ({ paypal: {} }));

import type { Queue } from 'bullmq';
import { WebhookProcessor } from './webhooks-processor.service';
import type { PlanSubscriptionsService } from '../plan-subscriptions/plan-subscriptions.service';
import type { PlanPricesService } from '../plan-prices/plan-prices.service';
import type { UserService } from '../users/users.service';
import type { UserBenefitService } from '../user-benefit/user-benefit.service';
import type { Helpers } from 'src/common/services/helpers.service';

const stripeSubscription = (status: string) => ({
  id: 'sub_1',
  status,
  customer: 'cus_1',
  cancel_at: null,
  cancel_at_period_end: false,
  default_payment_method: 'pm_1',
  metadata: {},
  items: { data: [{ id: 'si_1', price: { id: 'price_1' }, current_period_start: 1, current_period_end: 2 }] },
});

const build = () => {
  const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const planSubscriptionService = {
    findActiveSubscription: vi.fn().mockResolvedValue(null),
    findLatestSubscription: vi.fn().mockResolvedValue(null),
    create: vi.fn().mockResolvedValue({ id: 9, stripe_id: 'sub_1' }),
    update: vi.fn(),
  };
  const processor = new WebhookProcessor(
    planSubscriptionService as unknown as PlanSubscriptionsService,
    { findOneByStripeId: vi.fn().mockResolvedValue({ id: 3, price: 10 }) } as unknown as PlanPricesService,
    { findOneByStripeId: vi.fn().mockResolvedValue({ id: 7, stripe_customer_id: 'cus_1' }) } as unknown as UserService,
    {} as UserBenefitService,
    { deleteCached: vi.fn(), deleteManyCached: vi.fn() } as unknown as Helpers,
    { log: () => logger, traceCarrier: () => ({ service: 'api' }) } as never,
    { add: vi.fn() } as unknown as Queue,
    { recordSubscriptionStarted: vi.fn().mockResolvedValue(false) } as never,
  );
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), critical: vi.fn(), with: () => log };
  const handle = (sub: unknown) =>
    (processor as unknown as { handleSubscriptionUpdate(s: unknown, l: unknown): Promise<void> }).handleSubscriptionUpdate(sub, log);
  return { handle, planSubscriptionService };
};

describe('WebhookProcessor subscription updates', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ignores a late "active" snapshot of a subscription Stripe has since cancelled', async () => {
    retrieve.mockResolvedValue(stripeSubscription('canceled'));
    const { handle, planSubscriptionService } = build();
    await handle(stripeSubscription('active'));
    expect(retrieve).toHaveBeenCalledWith('sub_1');
    expect(planSubscriptionService.create).not.toHaveBeenCalled();
  });

  it('still starts a subscription Stripe reports as active', async () => {
    retrieve.mockResolvedValue(stripeSubscription('active'));
    const { handle, planSubscriptionService } = build();
    await handle(stripeSubscription('active')).catch(() => undefined);
    expect(planSubscriptionService.create).toHaveBeenCalledWith(
      expect.objectContaining({ stripe_id: 'sub_1', is_active: true, user_id: 7 }),
    );
  });
});
