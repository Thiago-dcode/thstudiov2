import type { JobMap, JobName, JobScheduler, QueueDefinition, ScheduleJobOptions, ScheduleRepeat } from '../../ports';
import { assertScheduleArgs } from '../../schedule-validation';
import { toStoredJobOptions, type InMemoryStore, type StoredSchedule } from './store';

/**
 * In-memory schedules, one per `(queue, scheduleId)`, replaced on every upsert. `everyMs` schedules
 * add their job on a `setInterval` (no trace id, as scheduled jobs never have one); `cron` schedules
 * are recorded but never fire. `close()` clears every interval.
 */
export class InMemoryScheduler implements JobScheduler {
    private closed = false;

    constructor(readonly store: InMemoryStore) {}

    async upsertSchedule<J extends JobMap, N extends JobName<J>>(
        queue: QueueDefinition<J>,
        scheduleId: string,
        repeat: ScheduleRepeat,
        job: { name: N; payload?: J[N]; options?: ScheduleJobOptions },
    ): Promise<void> {
        assertScheduleArgs(scheduleId, repeat);
        if (this.closed) throw new Error('Message scheduler is closed');
        const schedules = this.store.schedules(queue.name);
        const previous = schedules.get(scheduleId);
        if (previous?.timer) clearInterval(previous.timer);

        const schedule: StoredSchedule = { repeat, name: job.name, payload: job.payload, options: job.options };
        if ('everyMs' in repeat) {
            let runs = 0;
            schedule.timer = setInterval(() => {
                this.store.add(queue.name, job.name, job.payload ?? {}, {
                    ...toStoredJobOptions(job.options),
                    jobId: `schedule:${scheduleId}:${++runs}:${Date.now()}`,
                });
            }, repeat.everyMs);
            schedule.timer.unref?.();
        }
        schedules.set(scheduleId, schedule);
    }

    async close(): Promise<void> {
        this.closed = true;
        for (const schedule of this.store.allSchedules()) {
            if (schedule.timer) clearInterval(schedule.timer);
            schedule.timer = undefined;
        }
    }
}
