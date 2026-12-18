import type { JobMap, QueueAdmin, QueueDefinition } from '../../ports';
import { assertGlobalConcurrency } from '../../schedule-validation';
import type { BullMqConnectionConfig } from './config';
import { withShortLivedQueue } from './scheduler';

/** BullMQ queue settings, each on a short-lived `Queue` that is always closed. */
export class BullMqQueueAdmin implements QueueAdmin {
    constructor(private readonly config: Pick<BullMqConnectionConfig, 'connection' | 'prefix'>) {}

    async setGlobalConcurrency(queue: QueueDefinition<JobMap>, limit: number | undefined): Promise<void> {
        assertGlobalConcurrency(queue.name, limit);
        await withShortLivedQueue(this.config, queue.name, async (handle) => {
            if (limit === undefined) await handle.removeGlobalConcurrency();
            else await handle.setGlobalConcurrency(limit);
        });
    }

    /** Nothing stays open between calls. */
    async close(): Promise<void> {}
}
