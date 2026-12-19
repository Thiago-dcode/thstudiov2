const producer = vi.hoisted(() => ({
  enqueue: vi.fn(async () => ({ id: 'j', queue: 'q', name: 'n' })),
  enqueueBulk: vi.fn(async () => []),
  close: vi.fn(async () => undefined),
}));
vi.mock('../config/messaging', () => ({
  jobProducer: () => producer,
  jobConsumer: vi.fn(),
  closeMessaging: vi.fn(),
  messaging: vi.fn(),
}));
const queueCtor = vi.hoisted(() => vi.fn());
vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(function (name: string) {
    queueCtor(name);
    return { add: vi.fn(), close: vi.fn(), addBulk: vi.fn(), name };
  }),
  QueueEvents: vi.fn(),
}));

import {
  COMPLETE_ACCOUNT_INVITATION_QUEUE,
  JOB_SEND_COMPLETE_ACCOUNT_INVITATION,
} from '../queues';
import { JobDispatcher } from '../job-dispatcher';

describe('JobDispatcher.createCompleteAccountInvitationJob', () => {
  beforeEach(() => {
    producer.enqueue.mockReset().mockResolvedValue({
      id: 'j',
      queue: COMPLETE_ACCOUNT_INVITATION_QUEUE,
      name: JOB_SEND_COMPLETE_ACCOUNT_INVITATION,
    });
    queueCtor.mockClear();
  });

  it('AC-5: one job on the invitation queue with payload { user_id, step } and the deterministic jobId', async () => {
    await JobDispatcher.createCompleteAccountInvitationJob({ user_id: 42, step: 2 });

    expect(queueCtor).not.toHaveBeenCalled();
    expect(producer.enqueue).toHaveBeenCalledTimes(1);
    const [queue, name, data, opts] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue.name).toBe(COMPLETE_ACCOUNT_INVITATION_QUEUE);
    expect(name).toBe(JOB_SEND_COMPLETE_ACCOUNT_INVITATION);
    expect(data).toEqual({ user_id: 42, step: 2 });
    expect(opts).toEqual(
      expect.objectContaining({
        jobId: 'complete-account-invitation-42-2',
        removeOnComplete: true,
        removeOnFail: true,
        attempts: 3,
        backoff: { type: 'exponential', delayMs: 1000 },
      }),
    );
  });

  it('AC-5: the queue and job names match the plan', () => {
    expect(COMPLETE_ACCOUNT_INVITATION_QUEUE).toBe('complete-account-invitation');
    expect(JOB_SEND_COMPLETE_ACCOUNT_INVITATION).toBe('send-complete-account-invitation');
  });
});
