import type { InspectedJob, JobMap, QueueCounts, QueueDefinition, QueueInspector, QueueJobState } from '../../ports';
import type { InMemoryStore, StoredJob } from './store';

const STATES: readonly QueueJobState[] = ['waiting', 'delayed', 'active', 'completed', 'failed'];

const toInspected = (job: StoredJob, withPayload: boolean | undefined): InspectedJob => ({
    id: job.id,
    name: job.name,
    state: job.state,
    enqueuedAt: job.timestamp,
    attemptsMade: job.attemptsMade,
    ...(job.state === 'waiting' ? { waitingSince: job.waitingSince ?? job.timestamp } : {}),
    ...(job.state === 'delayed' && job.dueAt !== undefined ? { dueAt: job.dueAt } : {}),
    ...(job.state === 'completed' || job.state === 'failed'
        ? { finishedAt: job.finishedAt ?? job.timestamp }
        : {}),
    ...(job.state === 'failed' && job.failedReason !== undefined ? { failedReason: job.failedReason } : {}),
    ...(withPayload ? { payload: job.data } : {}),
});

/** In-memory inspector: reads the same store the producer and consumer of the service use. */
export class InMemoryQueueInspector implements QueueInspector {
    constructor(private readonly store: InMemoryStore) {}

    async counts(queue: QueueDefinition<JobMap>): Promise<QueueCounts> {
        const counts = Object.fromEntries(STATES.map((state) => [state, 0])) as QueueCounts;
        for (const job of this.store.jobsOf(queue.name)) counts[job.state] += 1;
        return counts;
    }

    async getJob(
        queue: QueueDefinition<JobMap>,
        jobId: string,
        options?: { withPayload?: boolean },
    ): Promise<InspectedJob | null> {
        const job = this.store.getJob(queue.name, jobId);
        return job ? toInspected(job, options?.withPayload) : null;
    }

    async listJobs(
        queue: QueueDefinition<JobMap>,
        states: QueueJobState | readonly QueueJobState[],
        options?: { limit?: number; withPayload?: boolean },
    ): Promise<InspectedJob[]> {
        const wanted = typeof states === 'string' ? [states] : [...new Set(states)];
        const all = this.store.jobsOf(queue.name);
        const result: InspectedJob[] = [];
        for (const state of wanted) {
            const inState = all.filter((job) => job.state === state).map((job) => toInspected(job, options?.withPayload));
            if (state === 'waiting') inState.sort((a, b) => (a.waitingSince ?? 0) - (b.waitingSince ?? 0));
            else if (state === 'delayed') inState.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
            else if (state === 'completed' || state === 'failed') {
                inState.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
            }
            result.push(...(options?.limit === undefined ? inState : inState.slice(0, Math.max(0, options.limit))));
        }
        return result;
    }

    async close(): Promise<void> {}
}
