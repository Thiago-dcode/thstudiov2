import { Queue } from 'bullmq';
import { logService } from '@repo/logging/config/logging';
import type { JobMap, JobName, JobScheduler, QueueDefinition, ScheduleJobOptions, ScheduleRepeat } from '../../ports';
import { assertScheduleArgs } from '../../schedule-validation';
import { bullMqConnectionOptions, type BullMqConnectionConfig } from './config';
import { toBullMqJobOptions } from './options';

let queueLogger: ReturnType<typeof logService.lib> | undefined;
const queueLog = () => (queueLogger ??= logService.lib({ defaultOptions: { channel: 'queue' } }));

/** Opens a short-lived `Queue` (with an `error` listener), runs `fn`, and always closes it. */
export async function withShortLivedQueue<T>(
    config: Pick<BullMqConnectionConfig, 'connection' | 'prefix'>,
    name: string,
    fn: (queue: Queue) => Promise<T>,
): Promise<T> {
    const queue = new Queue(name, bullMqConnectionOptions(config));
    // Without a listener an `error` event (Redis down) would crash the process.
    queue.on('error', (error) => {
        queueLog().error('Queue connection error', {
            queue: name,
            error_name: error.name,
            error_message: error.message.slice(0, 300),
            operation: 'admin',
        });
    });
    try {
        return await fn(queue);
    } finally {
        await queue.close();
    }
}

/**
 * BullMQ job schedulers (`upsertJobScheduler`): one stored scheduler per `(queue, scheduleId)`,
 * replaced on every upsert. Each call opens and closes its own `Queue`, so nothing stays open.
 */
export class BullMqScheduler implements JobScheduler {
    constructor(private readonly config: Pick<BullMqConnectionConfig, 'connection' | 'prefix'>) {}

    async upsertSchedule<J extends JobMap, N extends JobName<J>>(
        queue: QueueDefinition<J>,
        scheduleId: string,
        repeat: ScheduleRepeat,
        job: { name: N; payload?: J[N]; options?: ScheduleJobOptions },
    ): Promise<void> {
        assertScheduleArgs(scheduleId, repeat);
        const repeatOpts = 'cron' in repeat
            ? { pattern: repeat.cron, ...(repeat.tz !== undefined ? { tz: repeat.tz } : {}) }
            : { every: repeat.everyMs };
        await withShortLivedQueue(this.config, queue.name, (handle) =>
            handle.upsertJobScheduler(scheduleId, repeatOpts, {
                name: job.name,
                ...(job.payload !== undefined ? { data: job.payload } : {}),
                opts: toBullMqJobOptions(job.options),
            }),
        );
    }

    /** Nothing stays open between calls. */
    async close(): Promise<void> {}
}
