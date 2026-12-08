const add = vi.hoisted(() => (vi.fn()));
const close = vi.hoisted(() => (vi.fn()));
const queueNames: string[] = vi.hoisted(() => ([]));

// No Redis: every `new Queue` is a stub recording what was added to it.
vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(function (name: string) {
    queueNames.push(name);
    return { add, close, addBulk: vi.fn(), name };
  }),
  QueueEvents: vi.fn(),
}));
vi.mock('@repo/common-lib/config', () => ({
  config: () => ({ redis: { url: 'redis://stub' } }),
}));

import {
  COMPLETE_ACCOUNT_INVITATION_QUEUE,
  JOB_SEND_COMPLETE_ACCOUNT_INVITATION,
} from '@repo/common-lib/constants/queues';
import { QueueHelper } from '../queue-helper';

describe('QueueHelper.createCompleteAccountInvitationJob', () => {
  beforeEach(() => {
    add.mockReset().mockResolvedValue(undefined);
    close.mockReset().mockResolvedValue(undefined);
    queueNames.length = 0;
  });

  it('AC-5: one job on the invitation queue with payload { user_id, step } and the deterministic jobId', async () => {
    await QueueHelper.createCompleteAccountInvitationJob({ user_id: 42, step: 2 });

    expect(queueNames).toEqual([COMPLETE_ACCOUNT_INVITATION_QUEUE]);
    expect(add).toHaveBeenCalledTimes(1);
    const [name, data, opts] = add.mock.calls[0];
    expect(name).toBe(JOB_SEND_COMPLETE_ACCOUNT_INVITATION);
    expect(data).toEqual({ user_id: 42, step: 2 });
    expect(opts).toEqual(
      expect.objectContaining({
        jobId: 'complete-account-invitation-42-2',
        removeOnComplete: true,
        removeOnFail: true,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      }),
    );
  });

  it('AC-5: the queue and job names match the plan', () => {
    expect(COMPLETE_ACCOUNT_INVITATION_QUEUE).toBe('complete-account-invitation');
    expect(JOB_SEND_COMPLETE_ACCOUNT_INVITATION).toBe('send-complete-account-invitation');
  });
});
