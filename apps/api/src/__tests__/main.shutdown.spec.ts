/**
 * Plan AC-34: the api's stop is bounded step by step, and a failing or hanging step never skips the
 * next one (the log settle in particular). Runs the real `shutdownApi` with fakes and the real
 * `withTimeout`; the wiring in `main.ts` is covered by `main.close-messaging.spec.ts`.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  ADAPTER_CLOSE_TIMEOUT_MS,
  CONSUMER_CLOSE_TIMEOUT_MS,
  SETTLE_LOGS_TIMEOUT_MS,
  shutdownApi,
} from 'src/common/messaging/shutdown';

const ROOT = path.resolve(__dirname, '../../../..');

const run = (over: Partial<Parameters<typeof shutdownApi>[0]> = {}) => {
  const calls: string[] = [];
  const onError = vi.fn();
  const settleLogs = vi.fn(async () => void calls.push('settle'));
  const closeMessaging = vi.fn(async () => void calls.push('closeMessaging'));
  const closeAll = vi.fn(async () => void calls.push('closeAll'));
  const done = shutdownApi({
    disconnectAdapter: async () => void calls.push('adapter'),
    consumers: { closeAll },
    closeMessaging,
    settleLogs,
    onError,
    ...over,
  });
  return { done, calls, onError, settleLogs };
};

describe('AC-34: bounded, independent shutdown steps', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('runs adapter, consumers, messaging, then the log settle, with no error', async () => {
    const { done, calls, onError } = run();
    await done;
    expect(calls).toEqual(['adapter', 'closeAll', 'closeMessaging', 'settle']);
    expect(onError).not.toHaveBeenCalled();
  });

  it('a hung consumer close is reported at the timeout and the log settle still runs', async () => {
    const { done, calls, onError } = run({ consumers: { closeAll: () => new Promise(() => undefined) } });
    await vi.advanceTimersByTimeAsync(CONSUMER_CLOSE_TIMEOUT_MS - 1);
    expect(calls).not.toContain('settle');
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(onError).toHaveBeenCalledWith(
      'Shutdown cleanup failed:',
      expect.objectContaining({ message: expect.stringContaining('close consumers timed out') }),
    );
    expect(calls).toContain('settle');
  });

  it('a rejecting closeMessaging does not skip the log settle', async () => {
    const { done, calls, onError } = run({ closeMessaging: async () => Promise.reject(new Error('redis gone')) });
    await done;
    expect(onError).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['adapter', 'closeAll', 'settle']);
  });

  it('a failing websocket adapter does not skip consumers or the settle; with no adapter that step is skipped', async () => {
    const failing = run({ disconnectAdapter: async () => Promise.reject(new Error('nope')) });
    await failing.done;
    expect(failing.calls).toEqual(['closeAll', 'closeMessaging', 'settle']);

    const none = run({ disconnectAdapter: undefined });
    await none.done;
    expect(none.calls).toEqual(['closeAll', 'closeMessaging', 'settle']);
    expect(none.onError).not.toHaveBeenCalled();
  });

  it('the bounds add up to less than the 30 s stop of the rollout and the compose stop_grace_period', () => {
    const total = ADAPTER_CLOSE_TIMEOUT_MS + CONSUMER_CLOSE_TIMEOUT_MS + SETTLE_LOGS_TIMEOUT_MS;
    const rollout = fs.readFileSync(path.join(ROOT, 'infrastructure/scripts/lib/rollout.sh'), 'utf8');
    const graceMs = Number(/docker stop -t (\d+)/.exec(rollout)![1]) * 1000;
    expect(total).toBeLessThan(graceMs);

    const compose = fs.readFileSync(path.join(ROOT, 'infrastructure/docker/compose.prod.yaml'), 'utf8');
    const api = /\n {2}api:\n([\s\S]*?)(?=\n {2}\w[\w-]*:\n)/.exec(compose)?.[1] ?? '';
    const grace = /stop_grace_period:\s*(\d+)s/.exec(api)?.[1];
    expect(Number(grace) * 1000).toBeGreaterThan(total);
  });
});
