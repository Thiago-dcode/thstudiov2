import type { MockInstance } from 'vitest';
const constructEvent = vi.hoisted(() => (vi.fn()));

vi.mock('@repo/payments/services/payment-service/stripe', () => ({
  stripe: { webhooks: { constructEvent } },
  stripeWebhookSecret: 'whsec_SECRETWEBHOOK',
}));

import { logService } from '@repo/logging/config/logging';
import { BadRequestException } from '@nestjs/common';
import { runWithTraceId } from 'src/common/services/request-storage';
import { consoleLogger } from 'src/common/testing/console-logger';
import { stripeWebhooksQueue } from '@repo/messaging/queues';
import { createMemoryMessaging, storedJob } from 'src/common/testing/memory-messaging';
import { WebhooksController } from '../webhooks.controller';

const CREATED = 1_800_000_000;
const SIGNATURE = 't=1,v1=SECRETSIGNATURE';
const RAW = Buffer.from('{"raw":"SECRETRAWBODY"}');

const eventOf = (metadata: Record<string, string> | undefined): any => ({
  id: 'evt_1',
  type: 'customer.subscription.updated',
  created: CREATED,
  livemode: false,
  api_version: '2025-01-01',
  request: { id: 'req_stripe' },
  data: { object: { object: 'subscription', id: 'sub_1', customer: 'cus_1', metadata } },
});

const setup = () => {
  const lines: any[] = [];
  const capture = (spy: MockInstance) => spy.mockImplementation((line: unknown) => {
    try { lines.push(JSON.parse(String(line))); } catch { /* not a log line */ }
  });
  capture(vi.spyOn(console, 'log'));
  capture(vi.spyOn(console, 'warn'));
  capture(vi.spyOn(console, 'error'));
  vi.spyOn(logService, 'api').mockImplementation((cfg = {}) => consoleLogger(cfg));
  // The real producer and inspector over the in-memory adapter: what the controller stores is read back.
  const service = createMemoryMessaging();
  const queue = {
    /** The stored job for `evt_1`, or undefined when nothing was enqueued. */
    job: () => storedJob(service, stripeWebhooksQueue.name, 'stripe-evt_1'),
    waiting: async () => (await service.inspector.counts(stripeWebhooksQueue)).waiting,
  };
  const controller = new WebhooksController(service.producer, service.inspector);
  const call = (signature: string | undefined, rawBody: Buffer | undefined, body?: unknown) =>
    runWithTraceId('HTTP-1', () => controller.stripe(signature as string, { rawBody, body }));
  return { controller, queue, lines, call, service };
};

const wh = (lines: any[], message: string) => lines.filter((l) => l.channel === 'webhooks' && l.message === message);

describe('WebhooksController logging', () => {
  beforeEach(() => {
    constructEvent.mockReset();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AC-23: no signature gives warn "Stripe webhook rejected" {missing_signature} and 400', async () => {
    const { call, lines, queue } = setup();
    await expect(call(undefined, RAW)).rejects.toBeInstanceOf(BadRequestException);
    const [line] = wh(lines, 'Stripe webhook rejected');
    expect(line.level).toBe('WARN');
    expect(line.extraInfo).toEqual({ reason: 'missing_signature' });
    expect(queue.job()).toBeUndefined();
  });

  it('AC-23: a parsed body without raw bytes gives exactly one critical "Stripe webhook raw body unavailable" and 400', async () => {
    const { call, lines } = setup();
    await expect(call(SIGNATURE, undefined, { id: 'evt_1', type: 'x' })).rejects.toBeInstanceOf(BadRequestException);
    const criticals = lines.filter((l) => l.level === 'CRITICAL');
    expect(criticals).toHaveLength(1);
    expect(criticals[0].message).toBe('Stripe webhook raw body unavailable');
    expect(criticals[0].channel).toBe('webhooks');
  });

  it.each([
    ['an empty body', undefined],
    ['an empty parsed object', {}],
    ['a text/plain body (parsed as an empty object or string)', 'hello'],
    ['null', null],
  ])('Round 1: %s without raw bytes warns {missing_body}, never critical', async (_n, body) => {
    const { call, lines, queue } = setup();
    await expect(call(SIGNATURE, undefined, body)).rejects.toBeInstanceOf(BadRequestException);
    expect(lines.filter((l) => l.level === 'CRITICAL')).toHaveLength(0);
    const [line] = wh(lines, 'Stripe webhook rejected');
    expect(line.level).toBe('WARN');
    expect(line.extraInfo).toEqual({ reason: 'missing_body' });
    expect(queue.job()).toBeUndefined();
  });

  it('AC-23: a bad signature gives critical {invalid_signature} and 400, with no signature or secret in any line', async () => {
    const { call, lines } = setup();
    constructEvent.mockImplementation(() => { throw new Error('No signatures found matching the expected signature'); });
    await expect(call(SIGNATURE, RAW)).rejects.toBeInstanceOf(BadRequestException);
    const [line] = wh(lines, 'Stripe webhook rejected');
    expect(line.level).toBe('CRITICAL');
    expect(line.extraInfo.reason).toBe('invalid_signature');
    const dumped = JSON.stringify(lines);
    expect(dumped).not.toMatch(/SECRETSIGNATURE|SECRETWEBHOOK|SECRETRAWBODY|whsec_/);
  });

  it.each(['waiting', 'delayed'])('AC-22: a job already queued (%s) gives "duplicate ignored" and enqueues nothing', async (kind) => {
    const { call, lines, queue, service } = setup();
    constructEvent.mockReturnValue(eventOf(undefined));
    await service.producer.enqueue(stripeWebhooksQueue, 'stripe-webhook', { id: 'evt_1' } as never, {
      jobId: 'stripe-evt_1',
      ...(kind === 'delayed' ? { delayMs: 60_000 } : {}),
    });
    await expect(call(SIGNATURE, RAW)).resolves.toEqual({ received: true });
    expect(queue.job()!.data).toEqual({ id: 'evt_1' });
    expect(await service.inspector.counts(stripeWebhooksQueue)).toMatchObject({ waiting: kind === 'waiting' ? 1 : 0, delayed: kind === 'delayed' ? 1 : 0 });
    const [line] = wh(lines, 'Stripe webhook duplicate ignored');
    expect(line.level).toBe('INFO');
    expect(line.extraInfo).toMatchObject({ stripe_event_id: 'evt_1', reason: 'already_queued', job_id: 'stripe-evt_1' });
  });

  it('AC-23: accepted with fresh metadata: the line takes the originating id and keeps the HTTP id in extraInfo', async () => {
    const { call, lines, queue } = setup();
    constructEvent.mockReturnValue(eventOf({ requestId: 'R', requestAt: String(CREATED - 60), user_id: '9' }));
    await expect(call(SIGNATURE, RAW)).resolves.toEqual({ received: true });
    const [line] = wh(lines, 'Stripe webhook accepted');
    expect(line.id).toBe('R');
    expect(line.extraInfo).toMatchObject({
      user_id: 9,
      stripe_event_id: 'evt_1',
      stripe_event_type: 'customer.subscription.updated',
      stripe_request_id: 'req_stripe',
      stripe_customer_id: 'cus_1',
      stripe_subscription_id: 'sub_1',
    });
    expect(line.extraInfo).toMatchObject({ job_id: 'stripe-evt_1', webhook_request_id: 'HTTP-1', livemode: false });
    const job = queue.job();
    expect(job.name).toBe('stripe-webhook');
    expect(job.data.id).toBe('evt_1');
    // Options that reach Redis stay value-identical to the former raw-queue enqueue (AC-21).
    expect(job.opts).toMatchObject({
      jobId: 'stripe-evt_1',
      priority: 1,
      attempts: 5,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: true,
      removeOnFail: 5000,
    });
    expect(JSON.parse(job.opts.telemetry.metadata).id).toBe('R');
  });

  it('AC-23: stale metadata keeps the HTTP request id', async () => {
    const { call, lines, queue } = setup();
    constructEvent.mockReturnValue(eventOf({ requestId: 'R', requestAt: String(CREATED - 10 * 86400) }));
    await call(SIGNATURE, RAW);
    expect(wh(lines, 'Stripe webhook accepted')[0].id).toBe('HTTP-1');
    expect(JSON.parse(queue.job().opts.telemetry.metadata).id).toBe('HTTP-1');
  });

  it('AC-23: metadata without requestAt (today\'s subscriptions) keeps the HTTP request id', async () => {
    const { call, lines } = setup();
    constructEvent.mockReturnValue(eventOf({ requestId: 'R' }));
    await call(SIGNATURE, RAW);
    expect(wh(lines, 'Stripe webhook accepted')[0].id).toBe('HTTP-1');
  });

  it('AC-23: no line contains the signature, the webhook secret, the raw body or the Stripe object', async () => {
    const { call, lines } = setup();
    constructEvent.mockReturnValue(eventOf({ requestId: 'R', requestAt: String(CREATED) }));
    await call(SIGNATURE, RAW);
    const dumped = JSON.stringify(lines);
    expect(dumped).not.toMatch(/SECRETSIGNATURE|SECRETWEBHOOK|SECRETRAWBODY|"object":"subscription"/);
  });

  it('AC-23: the controller no longer writes a "received" line', async () => {
    const { call, lines } = setup();
    constructEvent.mockReturnValue(eventOf(undefined));
    await call(SIGNATURE, RAW);
    expect(lines.some((l) => /received/i.test(l.message) && l.channel === 'webhooks')).toBe(false);
  });
});
