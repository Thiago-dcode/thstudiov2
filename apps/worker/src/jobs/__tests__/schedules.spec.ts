/**
 * Plan AC-54 (and AC-10 of the base plan): the worker's schedules, with the exact ids, repeat and
 * options, through the `JobScheduler` port. The adapter's `upsertJobScheduler` mapping (deep-equal
 * to the former direct calls) is proven in @repo/messaging `bull-mq-ports.test.ts`.
 */
vi.mock('@repo/common-lib/config', () => ({ config: () => ({ backup: { cron: '0 3 * * *' } }) }));

import { BACKUP_QUEUE, JOB_DATABASE_BACKUP, JOB_FLUSH_LOGS, LOG_QUEUE } from '@repo/common-lib/constants/queues';
import { backupQueue, logQueue } from '../queues';
import { LOG_FLUSH_EVERY_MS, scheduleDatabaseBackup, scheduleLogFlush, workerSchedules } from '../schedules';

const fakeScheduler = () => ({ upsertSchedule: vi.fn().mockResolvedValue(undefined), close: vi.fn() });

describe('worker schedules (AC-54)', () => {
  it('AC-10: LOG_FLUSH_EVERY_MS is five seconds', () => {
    expect(LOG_FLUSH_EVERY_MS).toBe(5_000);
  });

  it('workerSchedules is [backup, log flush], in that order', () => {
    expect(workerSchedules).toEqual([scheduleDatabaseBackup, scheduleLogFlush]);
  });

  it('the backup schedule keeps its id, cron in UTC and options, with no payload', async () => {
    const scheduler = fakeScheduler();
    await scheduleDatabaseBackup(scheduler);
    expect(scheduler.upsertSchedule).toHaveBeenCalledTimes(1);
    expect(scheduler.upsertSchedule).toHaveBeenCalledWith(
      backupQueue,
      JOB_DATABASE_BACKUP,
      { cron: '0 3 * * *', tz: 'UTC' },
      {
        name: JOB_DATABASE_BACKUP,
        options: { attempts: 3, backoff: { type: 'exponential', delayMs: 300_000 }, removeOnComplete: 30, removeOnFail: 30 },
      },
    );
    expect(backupQueue.name).toBe(BACKUP_QUEUE);
    expect(scheduler.upsertSchedule.mock.calls[0]![3]).not.toHaveProperty('payload');
  });

  it('AC-10: the log-flush schedule keeps its id, every 5 s, and options, with no payload', async () => {
    const scheduler = fakeScheduler();
    await scheduleLogFlush(scheduler);
    expect(scheduler.upsertSchedule).toHaveBeenCalledWith(
      logQueue,
      JOB_FLUSH_LOGS,
      { everyMs: 5_000 },
      { name: JOB_FLUSH_LOGS, options: { attempts: 1, removeOnComplete: true, removeOnFail: 100 } },
    );
    expect(logQueue.name).toBe(LOG_QUEUE);
  });

  it('a scheduler failure rejects', async () => {
    const scheduler = fakeScheduler();
    scheduler.upsertSchedule.mockRejectedValueOnce(new Error('redis down'));
    await expect(scheduleLogFlush(scheduler)).rejects.toThrow('redis down');
  });
});
