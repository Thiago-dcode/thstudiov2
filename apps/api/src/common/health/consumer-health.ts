import type { ConsumerHandle } from '@repo/messaging/services/message-service';
import { withTimeout } from '@repo/backend-lib/utils';

export type ConsumerStatus = { queue: string; ok: boolean; reason?: string };

/**
 * Whether one consumer is actually able to pull jobs: running, and its connection answers a real
 * round trip (`ping`, bounded by `timeoutMs`). Never throws: any error becomes a failing status
 * with the reason. `ping` covers the consumer's command connection only.
 */
export async function inspectConsumer(handle: ConsumerHandle, timeoutMs: number): Promise<ConsumerStatus> {
  const queue = handle.queue;
  try {
    if (!handle.isRunning()) return { queue, ok: false, reason: 'consumer is not running' };
    await withTimeout(handle.ping(), timeoutMs, `${queue} ping`);
    return { queue, ok: true };
  } catch (error) {
    return { queue, ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}

/** Only the failing consumers, so callers can log them and decide on `length`. */
export async function failingConsumers(
  handles: readonly ConsumerHandle[],
  timeoutMs: number,
): Promise<ConsumerStatus[]> {
  const statuses = await Promise.all(handles.map((handle) => inspectConsumer(handle, timeoutMs)));
  return statuses.filter((status) => !status.ok);
}
