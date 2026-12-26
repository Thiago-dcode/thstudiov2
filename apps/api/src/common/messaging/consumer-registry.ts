import { Injectable } from '@nestjs/common';
import type { ConsumerHandle } from '@repo/messaging/services/message-service';

/**
 * The consumers running in this process, registered by `QueueConsumer` as they start. Health and
 * the watchdog read it at check time (never in their own bootstrap hook), so provider order does
 * not matter.
 */
@Injectable()
export class ConsumerRegistry {
  private readonly registered = new Set<ConsumerHandle>();

  register(handle: ConsumerHandle): void {
    this.registered.add(handle);
  }

  unregister(handle: ConsumerHandle): void {
    this.registered.delete(handle);
  }

  /**
   * Closes every registered consumer (each finishes its running jobs), whatever the driver. A
   * handle that fails to close does not stop the others. Used by the SIGTERM path in `main.ts`.
   */
  async closeAll(): Promise<void> {
    await Promise.allSettled(this.handles().map((handle) => handle.close()));
  }

  handles(): readonly ConsumerHandle[] {
    return [...this.registered];
  }
}
