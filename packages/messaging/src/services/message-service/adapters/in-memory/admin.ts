import type { JobMap, QueueAdmin, QueueDefinition } from '../../ports';
import { assertGlobalConcurrency } from '../../schedule-validation';
import type { InMemoryStore } from './store';

/** In-memory queue settings: the global limit caps the queue's consumer at `min(local, global)`. */
export class InMemoryQueueAdmin implements QueueAdmin {
    constructor(readonly store: InMemoryStore) {}

    async setGlobalConcurrency(queue: QueueDefinition<JobMap>, limit: number | undefined): Promise<void> {
        assertGlobalConcurrency(queue.name, limit);
        this.store.setGlobalConcurrency(queue.name, limit);
    }

    async close(): Promise<void> {}
}
