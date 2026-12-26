import {
  Controller,
  Post,
  Req,
  Headers,
  BadRequestException,
  Inject,
} from '@nestjs/common';
import {
  stripe,
  stripeWebhookSecret,
} from '@repo/payments/services/payment-service/stripe';
import type { StripeWebhookJobInput } from '@repo/common-lib/types/stripe-webhook';
import { stripeWebhooksQueue } from '@repo/messaging/queues';
import type { JobProducer, QueueInspector } from '@repo/messaging/services/message-service';
import { JOB_PRODUCER, QUEUE_INSPECTOR } from 'src/common/messaging/messaging.tokens';
import type Stripe from 'stripe';
import { StripeService } from 'src/common/services/stripe.service';
import { stripeEventRefs } from './stripe-event-refs';
import { Public } from 'src/common/decorators/public.decorator';
import { JOB_STRIPE_WEBHOOK } from '@repo/common-lib/constants/queues';
import { Throttle } from '@nestjs/throttler';
import { currentRequestId } from 'src/common/services/request-storage';
import { apiLogger, apiTraceCarrier } from 'src/common/services/request.service';

@Throttle({
  short: { ttl: 1000, limit: 50 },
  medium: { ttl: 10000, limit: 200 },
  long: { ttl: 60000, limit: 500 },
})
@Controller('webhooks')
export class WebhooksController {
  private readonly logger = apiLogger('webhooks', { operation: 'receive-stripe-webhook' });

  constructor(
    @Inject(JOB_PRODUCER) private readonly producer: JobProducer,
    @Inject(QUEUE_INSPECTOR) private readonly inspector: QueueInspector,
  ) { }

  @Public()
  @Post('stripe')
  async stripe(
    @Headers('stripe-signature') signature: string,
    @Req() req: { rawBody?: Buffer; body?: unknown },
  ) {
    // No "received" line: api.access already records the request. Never the body or signature.
    if (!signature) {
      this.logger.warn('Stripe webhook rejected', { reason: 'missing_signature' });
      throw new BadRequestException('Missing stripe-signature header');
    }
    if (!req.rawBody) {
      // Nest only keeps raw bytes for bodies its json/urlencoded parser read. A parsed body with no
      // raw bytes means the parser setup lost them, and every real webhook fails until fixed. An
      // empty or text/plain body is just a bad request anyone can send: never alert on that.
      const parsedButRawLost =
        !!req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0;
      if (parsedButRawLost) this.logger.critical('Stripe webhook raw body unavailable');
      else this.logger.warn('Stripe webhook rejected', { reason: 'missing_body' });
      throw new BadRequestException('Raw body not available');
    }

    let event: Stripe.Event;

    try {
      event = stripe.webhooks.constructEvent(
        req.rawBody,
        signature,
        stripeWebhookSecret,
      );
    } catch (err: unknown) {
      // Critical: either a forged request (suspicious) or STRIPE_WEBHOOK_SECRET drifted from the
      // signer, in which case every real webhook is lost. Both need a human; the alert is throttled.
      this.logger.critical('Stripe webhook rejected', {
        reason: 'invalid_signature',
        error_message: err instanceof Error ? err.message : 'Unknown error',
      });
      throw new BadRequestException('Webhook signature verification failed');
    }

    // Rejoin the request that caused this event, when the object carries a fresh trace id: the
    // webhook's own lines and its job use it. api.access / api.error keep the HTTP request id.
    const webhookRequestId = currentRequestId();
    const refs = stripeEventRefs(event);
    const traceId = StripeService.traceIdFromMetadata(refs.metadata, event.created) ?? webhookRequestId;
    const log = apiLogger('webhooks', { operation: 'receive-stripe-webhook', traceId });

    const jobId = `stripe-${event.id}`;
    // Stripe retries deliveries; the queue would silently drop the duplicate add, so say so.
    if (await this.inspector.getJob(stripeWebhooksQueue, jobId)) {
      log.info('Stripe webhook duplicate ignored', { ...refs.ids, reason: 'already_queued', job_id: jobId });
      return { received: true };
    }

    log.info('Stripe webhook accepted', {
      ...refs.ids,
      job_id: jobId,
      livemode: event.livemode,
      api_version: event.api_version ?? null,
      webhook_request_id: webhookRequestId,
    });

    await this.producer.enqueue(stripeWebhooksQueue, JOB_STRIPE_WEBHOOK, event as unknown as StripeWebhookJobInput, {
      jobId,
      priority: 1,
      removeOnComplete: true,
      removeOnFail: 5000,
      attempts: 5,
      backoff: { type: 'exponential', delayMs: 1000 },
      trace: apiTraceCarrier(traceId),
    });

    return { received: true };
  }

  // @Post('paypal')
  // async handlePaypalWebhook(@Body() body: unknown) {
  //     // await this.webhooksService.handlePaypalEvent(body);

  //     return { received: true };
  // }
}
