/**
 * The Stripe event as the `stripe-webhooks` queue carries it. Structural on purpose: the full
 * `Stripe.Event` type lives with the api, and the payload is the verified event as received.
 */
export type StripeWebhookJobInput = {
  id: string;
  type: string;
  created: number;
  livemode: boolean;
  api_version?: string | null;
  data: { object: unknown };
} & Record<string, unknown>;
