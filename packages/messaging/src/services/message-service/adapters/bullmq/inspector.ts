import { Queue, type Job, type JobType } from 'bullmq';
import { logService } from '@repo/logging/config/logging';
import type { InspectedJob, JobMap, QueueCounts, QueueDefinition, QueueInspector, QueueJobState } from '../../ports';
import { bullMqConnectionOptions, type BullMqConnectionConfig } from './config';

/** Built on first use, like the producer's: importing this opens nothing. */
let queueLogger: ReturnType<typeof logService.lib> | undefined;
const queueLog = () => (queueLogger ??= logService.lib({ defaultOptions: { channel: 'queue' } }));

/**
 * `prioritized` is not optional: a job enqueued with a `priority` sits in `prioritized`, never in
 * `wait`. There is no `paused` state in BullMQ 6: a paused queue keeps its jobs in `wait` /
 * `prioritized`. Jobs waiting for children also count as waiting.
 */
const WAITING_TYPES: JobType[] = ['wait', 'prioritized', 'waiting-children'];

/**
 * BullMQ 6 scores the delayed set as `dueAt * 0x1000 + counter` (`getDelayedScore.lua`), so the
 * due time is exact even for a retry, whose `timestamp` is still the creation time.
 */
export const DELAYED_SCORE_FACTOR = 0x1000;
export const delayedDueAt = (score: number) => Math.floor(score / DELAYED_SCORE_FACTOR);

type TimedJob = Pick<Job, 'timestamp'> & Partial<Pick<Job, 'delay' | 'processedOn' | 'attemptsMade'>>;

/**
 * When a job (re)entered `wait`/`prioritized`. `timestamp` is the creation time and never moves,
 * so a job retried after a backoff would look as old as its first attempt. A retry re-enters at
 * about `processedOn` (start of the last attempt) + `delay` (the backoff, which BullMQ writes to
 * `delay`); a stalled job moved back re-enters after `processedOn`. A delayed first enqueue enters
 * at `timestamp + delay`. A retry really re-enters at failure time + backoff, so this overstates
 * its age by the last attempt's duration (seconds, far under any stuck threshold).
 */
export function pendingSince(job: TimedJob): number {
    const delay = job.delay ?? 0;
    const lastAttempt = job.processedOn ? job.processedOn + ((job.attemptsMade ?? 0) > 0 ? delay : 0) : 0;
    return Math.max(job.timestamp + delay, lastAttempt);
}

/** Due time of a delayed job when its score is unknown: the same estimate as `pendingSince`. */
export function estimatedDueAt(job: TimedJob): number {
    const delay = job.delay ?? 0;
    return Math.max(job.timestamp, job.processedOn ?? 0) + delay;
}

/** BullMQ's job state names → the port's. `null` for a job that no longer exists. */
function toState(state: string): QueueJobState | null {
    switch (state) {
        case 'wait':
        case 'waiting':
        case 'prioritized':
        case 'paused':
        case 'waiting-children':
            return 'waiting';
        case 'delayed':
        case 'active':
        case 'completed':
        case 'failed':
            return state;
        default:
            return null;
    }
}

/** The BullMQ job types holding jobs of a state, for listing. */
function typesOf(state: QueueJobState): JobType[] {
    // The same set `counts` sums, so a job counted as waiting is also listed.
    return state === 'waiting' ? WAITING_TYPES : [state];
}

/**
 * BullMQ inspector. Keeps one `Queue` per queue name (like the producer) and reads only; payloads
 * stay unread unless asked for.
 */
export class BullMqQueueInspector implements QueueInspector {
    private readonly queues = new Map<string, Queue>();
    private closed = false;

    constructor(private readonly config: BullMqConnectionConfig) {}

    async counts(queue: QueueDefinition<JobMap>): Promise<QueueCounts> {
        const raw = await this.queue(queue.name).getJobCounts(...WAITING_TYPES, 'delayed', 'active', 'failed', 'completed');
        const sum = (types: readonly string[]) => types.reduce((total, type) => total + (raw[type] ?? 0), 0);
        return {
            waiting: sum(WAITING_TYPES),
            delayed: sum(['delayed']),
            active: sum(['active']),
            failed: sum(['failed']),
            completed: sum(['completed']),
        };
    }

    async getJob(
        queue: QueueDefinition<JobMap>,
        jobId: string,
        options?: { withPayload?: boolean },
    ): Promise<InspectedJob | null> {
        const bull = this.queue(queue.name);
        // The state first, then the job: the hash read can only be as new as the state or newer, so
        // a job finishing in between never shows as `completed` with the attempts of its start.
        // (Reading the job first and asking it for its state afterwards gave exactly that mix.)
        const state = toState(await bull.getJobState(jobId));
        if (!state) return null;
        const job = await bull.getJob(jobId);
        if (!job) return null;
        const dueAt = state === 'delayed' ? (await this.delayedDueTimes(bull, undefined, jobId)).get(jobId) : undefined;
        return toInspected(job, state, dueAt, options?.withPayload);
    }

    async listJobs(
        queue: QueueDefinition<JobMap>,
        states: QueueJobState | readonly QueueJobState[],
        options?: { limit?: number; withPayload?: boolean },
    ): Promise<InspectedJob[]> {
        const bull = this.queue(queue.name);
        const wanted = typeof states === 'string' ? [states] : [...new Set(states)];
        const end = options?.limit === undefined ? -1 : options.limit - 1;
        if (options?.limit !== undefined && options.limit <= 0) return [];
        const result: InspectedJob[] = [];
        for (const state of wanted) {
            const ascending = state === 'waiting' || state === 'delayed';
            const jobs = (await bull.getJobs(typesOf(state), 0, end, ascending)).filter(Boolean) as Job[];
            const dueTimes = state === 'delayed' ? await this.delayedDueTimes(bull, end) : new Map<string, number>();
            const inspected = jobs.map((job) => toInspected(job, state, dueTimes.get(String(job.id)), options?.withPayload));
            if (state === 'waiting') inspected.sort((a, b) => (a.waitingSince ?? 0) - (b.waitingSince ?? 0));
            else if (state === 'delayed') inspected.sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
            else if (state === 'completed' || state === 'failed') {
                inspected.sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
            }
            result.push(...(options?.limit === undefined ? inspected : inspected.slice(0, options.limit)));
        }
        return result;
    }

    async close(): Promise<void> {
        this.closed = true;
        const queues = [...this.queues.values()];
        this.queues.clear();
        await Promise.all(queues.map((queue) => queue.close()));
    }

    /**
     * Job id → due time, from the delayed set's scores: the earliest-due jobs up to `end`, or one
     * job when `onlyId` is given. Empty when it cannot be read; the hash-based estimate applies then.
     */
    private async delayedDueTimes(queue: Queue, end: number | undefined, onlyId?: string): Promise<Map<string, number>> {
        const dueTimes = new Map<string, number>();
        try {
            const client = await queue.backend.client;
            if (onlyId !== undefined) {
                // `null` when the job left the delayed set since its state was read: no score, not 0.
                const raw = await client.zscore(queue.keys.delayed, onlyId);
                const score = raw === null ? NaN : Number(raw);
                if (Number.isFinite(score)) dueTimes.set(onlyId, delayedDueAt(score));
                return dueTimes;
            }
            const flat = await client.zrange(queue.keys.delayed, 0, end ?? -1, { WITHSCORES: true });
            for (let i = 0; i + 1 < flat.length; i += 2) {
                const score = Number(flat[i + 1]);
                if (Number.isFinite(score)) dueTimes.set(flat[i], delayedDueAt(score));
            }
        } catch {
            // Estimate instead.
        }
        return dueTimes;
    }

    private queue(name: string): Queue {
        if (this.closed) throw new Error('Queue inspector is closed');
        let queue = this.queues.get(name);
        if (!queue) {
            queue = new Queue(name, bullMqConnectionOptions(this.config));
            // Without a listener an `error` event (Redis down) would crash the process.
            queue.on('error', (error) => {
                queueLog().error('Queue connection error', {
                    queue: name,
                    error_name: error.name,
                    operation: 'inspect',
                });
            });
            this.queues.set(name, queue);
        }
        return queue;
    }
}

function toInspected(job: Job, state: QueueJobState, dueAt: number | undefined, withPayload: boolean | undefined): InspectedJob {
    return {
        id: String(job.id),
        name: job.name,
        state,
        enqueuedAt: job.timestamp,
        attemptsMade: job.attemptsMade,
        ...(state === 'waiting' ? { waitingSince: pendingSince(job) } : {}),
        ...(state === 'delayed' ? { dueAt: dueAt ?? estimatedDueAt(job) } : {}),
        ...(state === 'completed' || state === 'failed' ? { finishedAt: job.finishedOn ?? job.timestamp } : {}),
        ...(state === 'failed' && job.failedReason ? { failedReason: job.failedReason } : {}),
        ...(withPayload ? { payload: job.data } : {}),
    };
}
