import { withTimeout } from '@repo/backend-lib/utils';
import type { ConsumerRegistry } from './consumer-registry';

/** Closing the websocket adapter's Redis connections. */
export const ADAPTER_CLOSE_TIMEOUT_MS = 2_000;
/**
 * Closing the queue consumers waits for their running jobs; a hung Redis would otherwise hold the
 * exit until Docker's SIGKILL.
 */
export const CONSUMER_CLOSE_TIMEOUT_MS = 20_000;
/** Settling the log buffer, so a stuck push can't hold the exit. */
export const SETTLE_LOGS_TIMEOUT_MS = 5_000;
/**
 * The three bounds add up to 27 s: under the 30 s of `docker stop -t 30` (the rollout) and the
 * compose `stop_grace_period` of the api service. Raise them together with both.
 */

export type ApiShutdownSteps = {
  /** The websocket adapter's Redis connections, when one was installed. */
  disconnectAdapter?: () => Promise<void>;
  consumers: Pick<ConsumerRegistry, 'closeAll'>;
  /** Producer, scheduler, admin and inspector connections (`closeMessaging()`). */
  closeMessaging: () => Promise<void>;
  settleLogs: () => Promise<void>;
  onError?: (message: string, error: unknown) => void;
};

/**
 * The api's graceful stop on SIGTERM/SIGINT, in order: websocket adapter, consumers (they finish
 * their running jobs and log "Queue consumer stopped"), the remaining messaging connections, the log
 * settle. Each step has its own bound and its own catch, so a hang or failure in one never skips the
 * next; in particular the log settle always runs. Independent of the driver and of `REDIS_URL`.
 */
export async function shutdownApi({
  disconnectAdapter,
  consumers,
  closeMessaging,
  settleLogs,
  onError = (message, error) => console.error(message, error),
}: ApiShutdownSteps): Promise<void> {
  const step = async (label: string, timeoutMs: number, run: () => Promise<void>) => {
    try {
      await withTimeout(run(), timeoutMs, label);
    } catch (error) {
      onError('Shutdown cleanup failed:', error);
    }
  };
  if (disconnectAdapter) await step('disconnect websocket adapter', ADAPTER_CLOSE_TIMEOUT_MS, disconnectAdapter);
  await step('close consumers', CONSUMER_CLOSE_TIMEOUT_MS, async () => {
    await consumers.closeAll();
    await closeMessaging();
  });
  await step('settle logs', SETTLE_LOGS_TIMEOUT_MS, settleLogs);
}
