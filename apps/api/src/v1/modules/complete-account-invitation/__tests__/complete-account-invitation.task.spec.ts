const mockRunCronExclusive = vi.fn(async (_name: string, _ttl: number, job: () => Promise<void>) => {
  await job();
  return true;
});
vi.mock('src/common/utils/cron-lock', () => ({
  CRON_LOCK_TTL: { daily: 86_400_123 },
  runCronExclusive: (...args: [string, number, () => Promise<void>]) => mockRunCronExclusive(...args),
}));

const mockCreateJob = vi.fn();
vi.mock('@repo/messaging/job-dispatcher', async () => {
  const actual = (await vi.importActual<any>('@repo/messaging/job-dispatcher'));
  return {
    ...actual,
    JobDispatcher: { ...actual.JobDispatcher, createCompleteAccountInvitationJob: (...args: unknown[]) => mockCreateJob(...args) },
  };
});

import * as fs from 'node:fs';
import * as path from 'node:path';
import 'reflect-metadata';
// `@nestjs/schedule`'s metadata key (its `schedule.constants` is not in the package exports).
const SCHEDULE_CRON_OPTIONS = 'SCHEDULE_CRON_OPTIONS';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { CompleteAccountInvitationTask } from '../complete-account-invitation.task';

const CARRIER = { service: 'api', id: 'TRACE-1' };

const build = (rows: { id: number; step: 1 | 2 | 3 }[]) => {
  const lines: any[] = [];
  const capture = (line: unknown) => {
    try {
      lines.push(JSON.parse(String(line)));
    } catch {
      /* not a log line */
    }
  };
  vi.spyOn(console, 'log').mockImplementation(capture);
  vi.spyOn(console, 'warn').mockImplementation(capture);
  vi.spyOn(console, 'error').mockImplementation(capture);

  const userRepository = { findDueForCompleteAccountInvitation: vi.fn().mockResolvedValue(rows) };
  const requestService = consoleRequestService();
  requestService.traceCarrier = () => CARRIER as never;
  const task = new CompleteAccountInvitationTask(userRepository as never, requestService);
  return { task, userRepository, lines };
};

const ours = (lines: any[]) => lines.filter((l) => l.channel === 'complete-account-invitation');

describe('CompleteAccountInvitationTask', () => {
  beforeEach(() => {
    mockCreateJob.mockReset().mockResolvedValue(undefined);
    mockRunCronExclusive.mockClear();
  });
  afterEach(() => vi.restoreAllMocks());

  it('AC-6: @Cron 0 15 * * * UTC named complete-account-invitation', () => {
    const options = Reflect.getMetadata(
      SCHEDULE_CRON_OPTIONS,
      CompleteAccountInvitationTask.prototype.handleCompleteAccountInvitations,
    );
    expect(options).toMatchObject({ cronTime: '0 15 * * *', name: 'complete-account-invitation', timeZone: 'UTC' });
  });

  it('AC-6: runs inside runCronExclusive with the daily lock TTL', async () => {
    const { task } = build([]);
    await task.handleCompleteAccountInvitations();
    expect(mockRunCronExclusive).toHaveBeenCalledTimes(1);
    expect(mockRunCronExclusive.mock.calls[0][0]).toBe('complete-account-invitation');
    expect(mockRunCronExclusive.mock.calls[0][1]).toBe(86_400_123);
  });

  it('AC-6: CompleteAccountInvitationModule is in ALL_APP_MODULES', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'app.module.ts'), 'utf8');
    const list = source.match(/const ALL_APP_MODULES = \[([\s\S]*?)\];/)?.[1] ?? '';
    expect(list).toMatch(/\bCompleteAccountInvitationModule\b/);
  });

  it('AC-5: asks the repository for [1, 7, 14] days, a 3-day gap and a limit of 200', async () => {
    const { task, userRepository } = build([]);
    await task.handleCompleteAccountInvitations();
    expect(userRepository.findDueForCompleteAccountInvitation).toHaveBeenCalledWith([1, 7, 14], 3, 200);
  });

  it('AC-5: enqueues exactly one job per row with { user_id, step } and the trace carrier', async () => {
    const { task } = build([
      { id: 4, step: 1 },
      { id: 9, step: 2 },
      { id: 12, step: 3 },
    ]);
    await task.handleCompleteAccountInvitations();

    expect(mockCreateJob).toHaveBeenCalledTimes(3);
    expect(mockCreateJob.mock.calls).toEqual([
      [{ user_id: 4, step: 1 }, CARRIER],
      [{ user_id: 9, step: 2 }, CARRIER],
      [{ user_id: 12, step: 3 }, CARRIER],
    ]);
  });

  it('AC-13: one info "Complete account invitations queued" line per run with count/limit/capped', async () => {
    const { task, lines } = build([
      { id: 4, step: 1 },
      { id: 9, step: 2 },
    ]);
    await task.handleCompleteAccountInvitations();

    const own = ours(lines);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({
      level: 'INFO',
      channel: 'complete-account-invitation',
      operation: 'complete-account-invitation',
      message: 'Complete account invitations queued',
      extraInfo: { count: 2, limit: 200, capped: false },
    });
  });

  it('AC-13: the summary line is written when nothing is due', async () => {
    const { task, lines } = build([]);
    await task.handleCompleteAccountInvitations();
    const own = ours(lines);
    expect(own).toHaveLength(1);
    expect(own[0].extraInfo).toEqual({ count: 0, limit: 200, capped: false });
  });

  it('AC-13: capped is true when the run hits the 200 cap', async () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, step: 1 as const }));
    const { task, lines } = build(rows);
    await task.handleCompleteAccountInvitations();
    expect(mockCreateJob).toHaveBeenCalledTimes(200);
    expect(ours(lines)[0].extraInfo).toEqual({ count: 200, limit: 200, capped: true });
  });
});
