import {
    JOB_ERROR_500_MAIL,
    JOB_ON_SUBSCRIPTION_CHANGES,
    JOB_SEND_BATCH_EMAIL,
    JOB_SEND_MAIL,
    JOB_STRIPE_WEBHOOK,
    mailQueue,
    planSubscriptionsQueue,
    stripeWebhooksQueue,
    type MailJobs,
    type PlanSubscriptionsJobs,
    type StripeWebhookJobs,
} from '../queues';
import type { EmailDriverOptions, Error500MailPayload } from '@repo/common-lib/types/mail';
import type { JobHandlers } from '../services/message-service';

describe('queue handles for the api consumers', () => {
    it('AC-1: the stripe and plan-subscription handles resolve to the queue and job names in use', () => {
        expect(stripeWebhooksQueue.name).toBe('stripe-webhooks');
        expect(planSubscriptionsQueue.name).toBe('plan-subscriptions');
        expect(JOB_STRIPE_WEBHOOK).toBe('stripe-webhook');
        expect(JOB_ON_SUBSCRIPTION_CHANGES).toBe('on-subscription-changes');
    });

    it('AC-2: the mail handle lists all three jobs the producer and the processor use', () => {
        expect(mailQueue.name).toBe('mail');
        expect([JOB_SEND_MAIL, JOB_SEND_BATCH_EMAIL, JOB_ERROR_500_MAIL]).toEqual(['send-mail', 'send-batch-email', 'ERROR500MAIL']);
    });

    it('AC-1/AC-2: handler maps are exhaustive and typed per job (compile-time)', () => {
        const mail: JobHandlers<MailJobs> = {
            'send-mail': async (job) => {
                const payload: EmailDriverOptions = job.payload;
                return payload.subject;
            },
            'send-batch-email': async (job) => {
                const payload: readonly EmailDriverOptions[] = job.payload;
                return payload.length;
            },
            ERROR500MAIL: async (job) => {
                const payload: Error500MailPayload = job.payload;
                return payload.message;
            },
        };
        const stripe: JobHandlers<StripeWebhookJobs> = { 'stripe-webhook': async (job) => job.payload.type };
        const plans: JobHandlers<PlanSubscriptionsJobs> = {
            'on-subscription-changes': async (job) => job.payload.prevPlanId,
        };
        expect(Object.keys(mail)).toHaveLength(3);
        expect(Object.keys(stripe)).toEqual(['stripe-webhook']);
        expect(Object.keys(plans)).toEqual(['on-subscription-changes']);
    });
});
