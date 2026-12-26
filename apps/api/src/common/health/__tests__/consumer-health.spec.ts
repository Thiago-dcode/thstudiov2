import type { ConsumerHandle } from '@repo/messaging/services/message-service';
import { failingConsumers, inspectConsumer } from '../consumer-health';

type FakeOpts = { queue?: string; running?: boolean; ping?: () => Promise<void> };

const makeHandle = ({ queue = 'stripe-webhooks', running = true, ping = async () => undefined }: FakeOpts = {}): ConsumerHandle =>
  ({ queue, isRunning: () => running, ping }) as unknown as ConsumerHandle;

describe('inspectConsumer', () => {
  it('AC-2: passes a running consumer whose ping answers', async () => {
    await expect(inspectConsumer(makeHandle(), 1000)).resolves.toEqual({ queue: 'stripe-webhooks', ok: true });
  });

  it('AC-2: fails a consumer that is not running, without pinging', async () => {
    const ping = vi.fn();
    const result = await inspectConsumer(makeHandle({ running: false, ping }), 1000);
    expect(result).toMatchObject({ queue: 'stripe-webhooks', ok: false, reason: 'consumer is not running' });
    expect(ping).not.toHaveBeenCalled();
  });

  it('AC-2: fails (without throwing) when the ping rejects', async () => {
    const result = await inspectConsumer(makeHandle({ ping: async () => { throw new Error('connection closed'); } }), 1000);
    expect(result).toMatchObject({ ok: false, reason: 'connection closed' });
  });

  it('AC-2: fails (does not hang) when the ping never resolves', async () => {
    vi.useFakeTimers();
    try {
      const pending = inspectConsumer(makeHandle({ ping: () => new Promise(() => undefined) }), 3000);
      await vi.advanceTimersByTimeAsync(3000);
      const result = await pending;
      expect(result.ok).toBe(false);
      expect(result.reason).toMatch(/timed out/);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('failingConsumers', () => {
  it('AC-2: returns only the failing consumers with their queue names', async () => {
    const failing = await failingConsumers(
      [
        makeHandle({ queue: 'mail' }),
        makeHandle({ queue: 'plan-subscriptions', running: false }),
        makeHandle({ queue: 'stripe-webhooks', ping: async () => { throw new Error('down'); } }),
      ],
      1000,
    );
    expect(failing.map((f) => f.queue).sort()).toEqual(['plan-subscriptions', 'stripe-webhooks']);
  });

  it('AC-2: returns an empty list when all pass', async () => {
    await expect(failingConsumers([makeHandle(), makeHandle({ queue: 'mail' })], 1000)).resolves.toEqual([]);
  });
});
