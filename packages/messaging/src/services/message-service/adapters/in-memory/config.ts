import type { EnqueueOptions } from '../../ports';

/**
 * In-memory driver config. Single process, nothing persisted: for tests and local use only (see
 * `store.ts` for the full list of limits).
 */
export type InMemoryMessageConfig = {
    driver: 'memory';
    /** Applied to every enqueue; the call's own options win. */
    defaultEnqueueOptions?: Omit<EnqueueOptions, 'trace' | 'jobId' | 'deduplicationId' | 'deduplication'>;
};
