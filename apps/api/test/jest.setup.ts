// Jest global setup for @repo/api tests.
// Add any global beforeAll/afterAll hooks or jest matchers here.

// Importing API services can reach the Stripe singleton at module load. Unit and integration
// specs should not need STRIPE_SECRET_KEY just to load those services; Stripe-using tests provide
// their own per-spec implementation when needed.
jest.mock('@repo/backend-lib/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));
