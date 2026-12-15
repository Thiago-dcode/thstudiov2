import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { SetFreeSubscriptionEvent } from './events/set-free-subscription.event';
import { CancelSubscriptionRenewalEvent } from './events/cancel-subscription-renewal.event';
import { CancelAccountPaymentsEvent } from './events/cancel-account-payments.event';
import {
  CANCEL_ACCOUNT_PAYMENTS_EVENT,
  CANCEL_SUBSCRIPTION_RENEWAL_EVENT,
  SET_FREE_SUBSCRIPTION_EVENT,
} from '@repo/common-lib/constants/events';
import { PlanSubscriptionsRepository } from './plan-subscriptions.repository';
import { InitiatePlanSubscriptionRequest } from './requests/initiate-plan-subscription.request';
import { PlanPricesService } from '../plan-prices/plan-prices.service';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';
import { PlansService } from '../plans/plans.service';
import {
  CreatePlanSubscriptionInput,
  PlanSubscriptionSchema,
  UpdatePlanSubscriptionInput,
} from '@repo/common-lib/schemas/plan-subscription';
import { FullPlan } from '@repo/common-lib/types/plan';
import {
  HandleSubscriptionProcessInput,
  HandleSubscriptionProcessResponse,
} from '@repo/common-lib/types/plan-subscription';
import { Helpers } from 'src/common/services/helpers.service';
import { stripe } from '@repo/backend-lib/services/payment-service/stripe';
import { StripeService } from 'src/common/services/stripe.service';
import { paypal } from '@repo/backend-lib/services/payment-service/paypal';
import { PaymentMethodsService } from '../utils/payment-methods.service';
import {
  CACHE_KEY_ACTIVE_SUBSCRIPTION,
  CACHE_KEY_ACTIVE_PLAN,
} from '@repo/common-lib/constants/cache';
import { cleanObj } from '@repo/common-lib/utils/object';
import { CustomerPortalRequest } from './requests/customer-portal.request';
import { Benefit } from '@repo/common-lib/types/benefit';
import { UserBenefitService } from '../user-benefit/user-benefit.service';
import { config } from '@repo/common-lib/config';
import { UserRepository } from '../users/users.repository';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { PURCHASABLE_BILLING_TYPES } from '@repo/common-lib/constants/plan';

/** Same origin as APP_URL (scheme, host and port). */
const isAppUrl = (value: string): boolean => {
  try {
    const appUrl = getConfigValue('app').url;
    return !!appUrl && new URL(value).origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
};

@Injectable()
export class PlanSubscriptionsService {
  private readonly logger: ApiLogger;

  constructor(
    private readonly planSubscriptionsRepository: PlanSubscriptionsRepository,
    private readonly planPriceService: PlanPricesService,
    private readonly requestService: RequestService,
    private readonly planService: PlansService,
    private readonly paymentMethodsService: PaymentMethodsService,
    private readonly userBenefitsService: UserBenefitService,
    private readonly userRepository: UserRepository,
    private readonly helpers: Helpers,
  ) {
    this.logger = this.requestService.log('plan-subscriptions');
  }

  async initiate({
    plan_price_id,
    success_url,
    cancel_url,
    payment_method,
    benefit_id
  }: InitiatePlanSubscriptionRequest): Promise<HandleSubscriptionProcessResponse> {
    try {
      this.logger.info('Initiating plan subscription process', {
        plan_price_id,
        payment_method,
        benefit_id,
        userId: this.requestService.user.id
      });

      const paymentMethod =
        await this.paymentMethodsService.getOne(payment_method);
      if (!paymentMethod || !paymentMethod.enabled) {
        throw new HttpException('Payment method not available', 422);
      }
      // Stripe redirects the customer to these after checkout. The web form already restricts
      // them to our origin; a direct API call could otherwise send a paying customer anywhere.
      if (!isAppUrl(success_url) || !isAppUrl(cancel_url)) {
        throw new HttpException('Return URLs must be on this site', 422);
      }
      const planPrice = await this.planPriceService.findOne(plan_price_id);
      if (!planPrice) {
        throw new HttpException('Plan price does not exist', 422);
      }
      // A retired plan stays in the table for existing subscribers; nobody new may buy it.
      if (!planPrice.plan.is_active) {
        this.logger.warn('Attempted to subscribe to an inactive plan', { plan_price_id });
        throw new HttpException('Plan price does not exist', 422);
      }
      // Retired prices (old amounts, dropped billing periods) stay for existing subscribers and
      // webhooks; only active MONTHLY/YEARLY prices can be bought.
      const notPurchasableReason = !planPrice.is_active
        ? 'inactive-price'
        : !(PURCHASABLE_BILLING_TYPES as readonly string[]).includes(planPrice.billing_type)
          ? 'billing-type-not-purchasable'
          : null;
      if (notPurchasableReason) {
        this.logger.warn('Attempted to subscribe to a non-purchasable price', {
          plan_price_id,
          reason: notPurchasableReason,
        });
        throw new HttpException('Plan price does not exist', 422);
      }
      let currentUserSubscription =
        await this.planSubscriptionsRepository.findActiveSubscription(
          this.requestService.user.id,
        );

      if (!currentUserSubscription) {

        this.logger.info('No active subscription found, setting free subscription first', { userId: this.requestService.user.id });
        await this.setFreeSubscription(this.requestService.user.id);
        currentUserSubscription = await this.planSubscriptionsRepository.findActiveSubscription(this.requestService.user.id);
        if (!currentUserSubscription) {
          this.logger.error('Failed to find current user subscription after setting free plan', { userId: this.requestService.user.id });
          throw new HttpException("Something went wrong finding current user subscription", 500)
        }
      }
      if (currentUserSubscription?.plan_price_id === planPrice.id) {
        //This endpoint is only for downgrades or upgrades from a paid plan
        throw new HttpException(
          'User already has this plan',
          HttpStatus.BAD_REQUEST,
        );
      }
      if (planPrice.plan.is_free) {
        //This should be handle by a cancel method
        //Frontend should avoid request when is the free plan
        throw new HttpException(
          'Cannot activate a free plan.',
          HttpStatus.BAD_REQUEST,
        );
      }
      const data: HandleSubscriptionProcessInput = {
        currentUserSubscription,
        newPlanPrice: planPrice,
        successUrl: success_url,
        cancelUrl: cancel_url,
        benefit_id

      };
      let result: HandleSubscriptionProcessResponse;
      switch (payment_method) {
        case 'CARD':
          result = await this.handleStripeSubscription(data);
          break;
        case 'PAYPAL':
          result = await this.handlePaypalSubscription(data);
          break;
      }
      if (result.ok) {
        // Never `result`: its `redirect_url` is a bearer Checkout link.
        this.logger.info('Subscription process completed successfully', { ok: result.ok, payment_method });
        await this.helpers.deleteManyCached([
          CACHE_KEY_ACTIVE_SUBSCRIPTION(this.requestService.user.id),
          CACHE_KEY_ACTIVE_PLAN(this.requestService.user.id),
        ]);
      }
      return result;
    } catch (error) {
      this.logger.error('Error during initiate plan subscription process', {
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
        plan_price_id,
        payment_method,
        userId: this.requestService.user.id
      });
      const responseError: HandleSubscriptionProcessResponse = {
        message: 'Something went wrong',
        redirect_url: null,
        ok: false,
        paypal_error: null,
        stripe_error: null,
        retryable: false,
      };
      if (error instanceof HttpException) {
        const status = error.getStatus();
        responseError.message = error.message;
        responseError.retryable = status === 422 || status === 400;
      }
      return responseError;
    }
  }

  async cancel(userId: number) {
    const activeSubscription = await this.findActiveSubscription(userId);

    if (activeSubscription.plan_price.plan.is_free) {
      this.logger.info('Active plan is free, no cancellation needed', { userId, subscriptionId: activeSubscription.id });
      return activeSubscription;
    }

    if (activeSubscription.stripe_id) {
      // Cancel at end of billing cycle, not immediately
      const updatedStripeSub = await stripe.subscriptions.update(
        activeSubscription.stripe_id,
        { cancel_at_period_end: true, metadata: StripeService.traceMetadata(userId) },
      );
      await this.update(activeSubscription.id, {
        auto_renewal: false,
        cancel_at: updatedStripeSub.cancel_at
          ? new Date(updatedStripeSub.cancel_at * 1000)
          : null,
      });
      this.logger.info('Updated subscription status in database to cancel at period end', { userId, subscriptionId: activeSubscription.id, stripe_subscription_id: activeSubscription.stripe_id, cancel_at: updatedStripeSub.cancel_at });
    } else {
      this.logger.info('No Stripe ID found, canceling subscription immediately in database', { subscriptionId: activeSubscription.id, userId });
      await this.update(activeSubscription.id, {
        auto_renewal: false,
        cancel_at: null,
      });
    }

    //TODO: Send email to user
    return activeSubscription;
  }
  async findActiveSubscription(userId: number) {
    return await this.helpers.cacheRemember(CACHE_KEY_ACTIVE_SUBSCRIPTION(userId), this.planSubscriptionsRepository.findActiveSubscription(
      userId,
    ), {
      append_language: false,
      ttl: 1000 * 60 * 60 * 24,
    });
  }

  /**
   * The Stripe customer is created by the NEW_USER_EVENT listener after the account exists, but
   * the session token is signed at registration (instantly, for a wait-list-validated device) and
   * keeps whatever `stripe_customer_id` it had — null — for its whole life, refreshes included.
   * The token is only a shortcut: when it has no id, the database is the source of truth.
   */
  private async resolveStripeCustomerId(): Promise<string | null> {
    const user = this.requestService.user;
    if (!user) return null;
    if (user.stripe_customer_id) return user.stripe_customer_id;
    const stored = await this.userRepository.findOneBy('id', user.id);
    return stored?.stripe_customer_id ?? null;
  }

  async findLatestSubscription(userId: number) {
    return this.planSubscriptionsRepository.findLatestSubscription(userId);
  }
  async handleStripeSubscription({
    currentUserSubscription,
    newPlanPrice,
    successUrl,
    cancelUrl,
    benefit_id
  }: HandleSubscriptionProcessInput): Promise<HandleSubscriptionProcessResponse> {
    const customerId = await this.resolveStripeCustomerId();
    const userId = this.requestService.user.id;

    // Validate required Stripe IDs
    if (!customerId) {
      this.logger.error('Stripe customer ID not found for user', { userId: this.requestService.user.id });
      throw new HttpException(
        'Your account is still being set up. Please try again in a moment.',
        500,
      );
    }

    if (!newPlanPrice?.stripe_id) {
      this.logger.error('Plan price has no Stripe ID', { planPriceId: newPlanPrice?.id });
      throw new HttpException('This plan is not available for purchase.', 500);
    }
    try {
      const stripeSubscription = currentUserSubscription.stripe_id
        ? await stripe.subscriptions.retrieve(currentUserSubscription.stripe_id)
        : null;

      const paymentMethods =
        await StripeService.getUserPaymentMethod(customerId);
      const hasCompleteSubscription =
        currentUserSubscription &&
        currentUserSubscription?.stripe_id &&
        currentUserSubscription?.stripe_item_id &&
        stripeSubscription &&
        (stripeSubscription.status === 'active' ||
          stripeSubscription.status === 'trialing');
      paymentMethods.length > 0;
      if (!hasCompleteSubscription) {

        //Handle benefit.
        let benefit: Benefit | null = null;
        if (benefit_id && !(await this.userBenefitsService.redeemed(this.requestService.user.id, benefit_id))) {
          benefit = await this.userBenefitsService.getByIdAndUser(benefit_id, this.requestService.user.id);
          if (!benefit) {
            this.logger.info('Benefit not granted to user; checking out without it', { benefit_id });
          } else {
            this.logger.info('Benefit found and not redeemed', { benefit_id, benefitIdFromDb: benefit.id });
            // A benefit switched off after it was handed out no longer grants its trial.
            if (!benefit.active) {
              this.logger.info('Benefit is deactivated; checking out without it', { benefit_id });
              benefit = null;
            }
          }
        } else if (benefit_id) {
          this.logger.info('Benefit already redeemed or not requested', { benefit_id, redeemed: true });
        }

        // Trace on the session AND the subscription it creates, so its webhooks rejoin this request.
        const traceMetadata = StripeService.traceMetadata(userId);
        const session = await stripe.checkout.sessions.create({
          customer: customerId,
          client_reference_id: String(userId),
          metadata: traceMetadata,
          mode: 'subscription',

          // `name: 'auto'` is required by Stripe when an existing customer can enter a tax ID.
          customer_update: {
            address: 'auto',
            name: 'auto',
          },
          automatic_tax: {
            enabled: config().stripe.automaticTax,
          },
          // EU businesses can enter a VAT number (reverse charge).
          tax_id_collection: {
            enabled: true,
          },

          line_items: [
            {
              price: newPlanPrice?.stripe_id,
              quantity: 1,
            },
          ],
          subscription_data: {
            metadata: {
              ...traceMetadata,
              ...(benefit?.trial_days ? { benefit_id: String(benefit_id) } : {})
            },
            ...(benefit?.trial_days ? { trial_period_days: benefit.trial_days } : {})
          },
          payment_method_collection: benefit?.trial_days ? 'if_required' : 'always',
          success_url: successUrl,
          cancel_url: cancelUrl,
        });

        // Never `session.url`: it is a bearer payment link.
        this.logger.info(
          'Stripe checkout session created',
          {
            user_id: userId,
            stripe_customer_id: customerId,
            stripe_checkout_session_id: session.id,
            plan_price_id: newPlanPrice.id,
            stripe_price_id: newPlanPrice.stripe_id,
            trial_days: benefit?.trial_days ?? null,
            benefit_id: benefit ? benefit_id : null,
          },
        );

        return {
          ok: true,
          redirect_url: session.url,
          message: 'Need to checkout',
          stripe_error: null,
          retryable: false,
        };
      }
      const isUpgrade =
        currentUserSubscription.plan_price.price < newPlanPrice.price;

      const prorationBehavior = isUpgrade ? 'always_invoice' : 'none';
      const updatedSubscription = await stripe.subscriptions.update(currentUserSubscription.stripe_id, {
        items: [
          {
            id: currentUserSubscription.stripe_item_id,
            price: newPlanPrice.stripe_id,
          },
        ],
        metadata: StripeService.traceMetadata(userId),
        automatic_tax: {
          enabled: config().stripe.automaticTax,
        },
        proration_behavior: prorationBehavior,
        payment_behavior: isUpgrade ? 'error_if_incomplete' : undefined,
        billing_cycle_anchor:
          isUpgrade || newPlanPrice.id !== currentUserSubscription.plan_price_id
            ? 'now'
            : 'unchanged',
      });
      this.logger.info(
        'Stripe subscription plan changed',
        {
          user_id: userId,
          stripe_customer_id: customerId,
          stripe_subscription_id: currentUserSubscription.stripe_id,
          from_plan_price_id: currentUserSubscription.plan_price_id,
          to_plan_price_id: newPlanPrice.id,
          is_upgrade: isUpgrade,
          proration_behavior: prorationBehavior,
          stripe_status: updatedSubscription?.status ?? null,
        },
      );
      return {
        ok: true,
        redirect_url: null,
        message: 'Subscription updated',
        stripe_error: null,
        retryable: false,
      };
    } catch (error) {
      const stripeError = StripeService.parseError(error);
      // Our failure or Stripe's (no parsed error, or a 5xx) alerts; a card decline etc. is the
      // customer's and only warns.
      const isServerFailure = !stripeError || stripeError.statusCode >= 500;
      const logContext = {
        user_id: userId,
        stripe_customer_id: customerId,
        stripe_error: StripeService.errorSummary(stripeError, error),
        current_plan_subscription_id: currentUserSubscription?.id ?? null,
        to_plan_price_id: newPlanPrice?.id ?? null,
      };
      if (isServerFailure) this.logger.critical('Stripe subscription change failed', logContext);
      else this.logger.warn('Stripe subscription change failed', logContext);
      if (stripeError) {
        return {
          ok: false,
          redirect_url: null,
          message:
            stripeError?.message || 'Something went wrong, try again later',
          stripe_error: stripeError,
          retryable: stripeError.isRetryable,
        };
      }
    }
  }

  async handlePaypalSubscription({
    currentUserSubscription,
    newPlanPrice,
    successUrl,
    cancelUrl,
  }: HandleSubscriptionProcessInput): Promise<HandleSubscriptionProcessResponse> {
    throw new HttpException('Paypal payment method is not available', 422);
    const paypalClient = await paypal;
    if (!newPlanPrice?.paypal_id) {
      throw new HttpException('This plan is not available for purchase.', 422);
    }
    //Check if the subscription has a paypal_id
    const isUpgrade =
      currentUserSubscription.plan_price.price < newPlanPrice.price;

    //If is an updgrade we will enforce a brand new paypal subscription
    //Lately on the webhook, we will cancel the previous one.

    if (!currentUserSubscription.paypal_id || isUpgrade) {
      const subscription = await paypalClient.subscription.create({
        plan_id: newPlanPrice.paypal_id,
        quantity: '1',
        subscriber: {
          email_address: this.requestService.user.email,
        },
        application_context: {
          cancel_url: cancelUrl,
          return_url: successUrl,
          brand_name: 'A11STUDIO',
          shipping_preference: 'NO_SHIPPING',
          user_action: 'SUBSCRIBE_NOW',
        },
      });
      return {
        ok: true,
        message: 'Initialazing paypal subscription process',
        redirect_url: subscription.links.find((link) => link.rel === 'approve')
          .href,
        paypal_error: null,
        retryable: false,
      };
    }

    //downgrade

    return {
      message: '',
      ok: true,
      paypal_error: {},
      redirect_url: null,
      retryable: false,
    };
  }

  async getCustomerSubscriptionPortal(
    request: CustomerPortalRequest,
  ): Promise<{
    url: string;
  }> {
    const customerId = await this.resolveStripeCustomerId();
    if (!customerId) {
      throw new HttpException('Stripe customer not found', 422);
    }
    if (!request?.return_url || typeof request.return_url !== 'string') {
      throw new HttpException('return_url is required', 422);
    }
    let parsed: URL;
    try {
      parsed = new URL(request.return_url);
    } catch {
      throw new HttpException('return_url must be a valid URL', 422);
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      this.logger.error('return_url must be http(s)', { customerId, return_url: request.return_url });
      throw new HttpException('return_url must be http(s)', 422);
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: request.return_url,
    });
    // Never `session.url`: it is a bearer link into the customer's billing portal.
    this.logger.info('Stripe billing portal session created', { stripe_customer_id: customerId, portal_session_id: session?.id ?? null });
    if (!session?.url) {
      this.logger.error('Could not create customer portal session (no URL returned)', { customerId });
      throw new HttpException('Could not create customer portal session', 500);
    }
    return { url: session.url };
  }

  async setFreeSubscription(userId: number): Promise<{
    plan: Omit<FullPlan, 'translation'>;
    subscription: PlanSubscriptionSchema;
  }> {
    this.logger.info('Setting free subscription for user', { userId });
    //Plans with plan and plan prices must always exist. If not, BIG PROBLEM.
    const freePlan = await this.planService.findFreePlan();
    if (!freePlan) {
      this.logger.error('Free plan not found in database', { userId });
      throw new HttpException('Free plan not found', 500);
    }
    const lifetimePrice = freePlan.prices.find(
      (price) => price.billing_type === 'LIFETIME',
    );
    if (!lifetimePrice) {
      this.logger.error('Lifetime price not found for free plan', { planId: freePlan.id, userId });
      throw new HttpException('Lifetime price not found', 500);
    }

    const latestSubscription =
      await this.planSubscriptionsRepository.findLatestSubscription(userId);
    await this.desactivateAllUserSubscriptions(userId);

    const subscription = await this.create({
      is_active: true,
      is_trialing: false,
      amount: 0,
      payment_method: 'CARD',
      start_billing_date: new Date(),
      next_billing_date: this.helpers.getNextBillingDate(
        lifetimePrice.billing_type,
      ),
      user_id: userId,
      stripe_id: null,
      stripe_item_id: null,
      auto_renewal: true,
      cancel_at: null,
      paypal_id: null,
      plan_offer_id: null,
      prev_subscription_id: latestSubscription?.id ?? null,
      plan_price_id: lifetimePrice.id,
    });
    this.logger.info('Free subscription successfully set for user', { userId, subscriptionId: subscription.id, planPriceId: lifetimePrice.id });
    return {
      plan: freePlan,
      subscription
    }
  }
  async create(planData: CreatePlanSubscriptionInput) {
    this.logger.info('Creating new plan subscription', { userId: planData.user_id, planPriceId: planData.plan_price_id });
    const [planSubScription] = await Promise.all([
      this.planSubscriptionsRepository.create(planData),
      this.helpers.deleteManyCached([CACHE_KEY_ACTIVE_SUBSCRIPTION(planData.user_id), CACHE_KEY_ACTIVE_PLAN(planData.user_id)]),

    ])

    return planSubScription;
  }

  async desactivateAllUserSubscriptions(
    userId: string | number,
    skipSubscriptions: number[] = [],
  ) {
    this.logger.info('Deactivating all user subscriptions', { userId, skipSubscriptions });

    await Promise.all([
      this.helpers.deleteManyCached([
        CACHE_KEY_ACTIVE_SUBSCRIPTION(userId),
        CACHE_KEY_ACTIVE_PLAN(userId),
      ]),
      this.planSubscriptionsRepository.update(
        {
          is_active: false,
        },
        {
          wheres: [
            {
              column: 'user_id',
              operator: '=',
              value: userId,
            },
            ...(skipSubscriptions.length > 0
              ? [
                {
                  column: 'id',
                  operator: 'NOT IN' as const,
                  value: skipSubscriptions,
                },
              ]
              : []),
          ],
        },
      )
    ])

  }

  async findAll() {
    return `This action returns all plan subscriptions`;
  }

  async findOne(id: number) {
    return `This action returns a #${id} plan subscription`;
  }

  async update(
    id: number,
    updatePlanSubscriptionDto: UpdatePlanSubscriptionInput,
    userId?: number,
  ) {
    this.logger.info('Updating plan subscription', { subscriptionId: id, userId, updateData: updatePlanSubscriptionDto });
    if (userId) {
      await this.helpers.deleteManyCached([
        CACHE_KEY_ACTIVE_SUBSCRIPTION(userId),
        CACHE_KEY_ACTIVE_PLAN(userId),
      ]);
    }
    cleanObj(updatePlanSubscriptionDto)
    return await this.planSubscriptionsRepository.updateOne(
      id,
      updatePlanSubscriptionDto,
    );
  }

  remove(id: number) {
    return `This action removes a #${id} plan subscription`;
  }

  /**
   * Ends billing for good: the active paid subscription is cancelled immediately (renewal may
   * already have been stopped at request time, but the remaining paid period must not keep billing
   * a deleted account), then the Stripe customer, which holds the email and payment methods, is
   * removed. `plan_subscriptions` rows are kept (FK `SET NULL`) for invoice/tax retention.
   * Idempotent, so the account-deletion job can retry it after a partial failure.
   */
  async cancelPayments(userId: number, stripeCustomerId: string | null) {
    const subscription = await this.planSubscriptionsRepository.findActiveSubscription(userId);
    const ids = {
      user_id: userId,
      stripe_subscription_id: subscription?.stripe_id ?? undefined,
      stripe_customer_id: stripeCustomerId ?? undefined,
    };
    const outcome = { stripe_subscription_cancelled: false, stripe_customer_deleted: false, paypal_cancelled: false };
    if (subscription?.stripe_id) {
      try {
        await stripe.subscriptions.cancel(subscription.stripe_id);
        outcome.stripe_subscription_cancelled = true;
      } catch (error) {
        if (!this.isStripeMissing(error)) throw error;
      }
    }
    if (subscription?.paypal_id) {
      const cancelled = await (await paypal).subscription.cancel(
        subscription.paypal_id,
        'Account deleted',
      );
      outcome.paypal_cancelled = !!cancelled;
      if (!cancelled) {
        // Not thrown: PayPal also refuses an already-cancelled subscription, and retrying that
        // forever would block a legally required deletion. The critical log mails the admins, who can
        // check the subscription by its id.
        this.logger.critical(
          'PayPal subscription of deleted user could not be cancelled; check it manually',
          { ...ids, paypal_subscription_id: subscription.paypal_id, operation: 'hard-delete' },
        );
      }
    }
    if (stripeCustomerId) {
      try {
        await stripe.customers.del(stripeCustomerId);
        outcome.stripe_customer_deleted = true;
      } catch (error) {
        if (!this.isStripeMissing(error)) throw error;
      }
    }
    this.logger.info('Account payments cancelled', { ...ids, ...outcome, operation: 'hard-delete' });
  }

  /** Already cancelled/deleted on a previous attempt: treat as done so retries stay idempotent. */
  private isStripeMissing(error: unknown): boolean {
    const err = error as { code?: string; statusCode?: number };
    return err?.code === 'resource_missing' || err?.statusCode === 404;
  }

  /**
   * Account deletion's "also cancel my subscription now": stop renewal, keep the paid time. An
   * event (awaited via `emitAsync`) rather than a direct call because this module already imports
   * `UserModule`. Free plans are a no-op inside `cancel`.
   */
  @OnEvent(CANCEL_SUBSCRIPTION_RENEWAL_EVENT)
  async handleCancelSubscriptionRenewal(event: CancelSubscriptionRenewalEvent) {
    const active = await this.findActiveSubscription(event.userId);
    // Nothing to stop: no subscription, the free plan, or renewal already off.
    if (!active || active.plan_price.plan.is_free || !active.auto_renewal) return;

    if (active.paypal_id) {
      // `cancel()` only updates our row for PayPal (no Stripe id); PayPal itself would keep billing.
      // PayPal stops billing at once and has no "at period end", but our row keeps the plan until
      // `next_billing_date` exactly like the Stripe path. Throws so the deletion request fails
      // (and is not flagged) rather than leaving the user billed after they asked us to stop.
      const cancelled = await (await paypal).subscription.cancel(
        active.paypal_id,
        'Account deletion requested',
      );
      if (!cancelled) {
        throw new Error(`PayPal subscription [${active.paypal_id}] could not be cancelled`);
      }
    }
    await this.cancel(event.userId);
  }

  /**
   * Account hard delete's billing teardown, emitted by `UserService.deleteAccount` (an event
   * because this module already imports `UserModule`). `suppressErrors: false` is load-bearing:
   * the default would log and swallow a Stripe failure, and the account would then be deleted
   * while still billed instead of the job failing and retrying.
   */
  @OnEvent(CANCEL_ACCOUNT_PAYMENTS_EVENT, { suppressErrors: false })
  async handleCancelAccountPayments(event: CancelAccountPaymentsEvent) {
    await this.cancelPayments(event.userId, event.stripeCustomerId);
  }

  @OnEvent(SET_FREE_SUBSCRIPTION_EVENT)
  async handleSetFreeSubscription(event: SetFreeSubscriptionEvent) {
    const result = await this.setFreeSubscription(event.userId);
    this.logger.info(
      'Free plan set',
      { user_id: event.userId, plan_subscription_id: (result as { id?: number } | null)?.id ?? null },
    );
  }
}
