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

import { JOB_DELETE_USER_FOLDER, USER_FOLDERS_QUEUE } from '../queues';
import { JobDispatcher } from '../job-dispatcher';

const DTO = { batch_id: 610, user_public_id: 'user-public-uuid' };

describe('JobDispatcher.createDeleteUserFolderJob', () => {
  beforeEach(() => {
    producer.enqueue.mockReset().mockResolvedValue({ id: 'j', queue: USER_FOLDERS_QUEUE, name: JOB_DELETE_USER_FOLDER });
    queueCtor.mockClear();
  });

  it('round 3: one job on the user-folders queue with { batch_id, user_public_id } and the jobId delete-user-folder-${batch_id}', async () => {
    await JobDispatcher.createDeleteUserFolderJob(DTO);

    expect(queueCtor).not.toHaveBeenCalled();
    expect(producer.enqueue).toHaveBeenCalledTimes(1);
    const [queue, name, data, opts] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue.name).toBe(USER_FOLDERS_QUEUE);
    expect(name).toBe(JOB_DELETE_USER_FOLDER);
    expect(data).toEqual(DTO);
    expect(opts).toEqual(
      expect.objectContaining({
        jobId: 'delete-user-folder-610',
        priority: 10,
        removeOnComplete: true,
        removeOnFail: true,
        attempts: 3,
        backoff: { type: 'exponential', delayMs: 1000 },
      }),
    );
  });

  it('round 3: the jobId is per batch: a second delete of the same folder (new batch) gets a new id, the same batch the same id', async () => {
    await JobDispatcher.createDeleteUserFolderJob(DTO);
    await JobDispatcher.createDeleteUserFolderJob({ ...DTO, batch_id: 611 });
    await JobDispatcher.createDeleteUserFolderJob(DTO);

    expect((producer.enqueue.mock.calls as unknown as [any, string, any, any][]).map((call) => call[3].jobId)).toEqual([
      'delete-user-folder-610',
      'delete-user-folder-611',
      'delete-user-folder-610',
    ]);
  });

  it('AC-11: the queue and job names match the plan', () => {
    expect(USER_FOLDERS_QUEUE).toBe('user-folders');
    expect(JOB_DELETE_USER_FOLDER).toBe('delete-user-folder');
  });

  it('AC-11: carries the trace carrier of the caller into the job', async () => {
    const carrier = { service: 'api' as const, id: () => 'trace-xyz' };
    await JobDispatcher.createDeleteUserFolderJob(DTO, carrier);

    const opts = (producer.enqueue.mock.calls[0] as unknown as [any, string, any, any])[3];
    expect(opts.trace).toBe(carrier);
  });

  it('AC-11: a failed enqueue rejects without opening a direct Queue', async () => {
    producer.enqueue.mockRejectedValueOnce(new Error('redis down'));

    await expect(JobDispatcher.createDeleteUserFolderJob(DTO)).rejects.toThrow('redis down');
    expect(queueCtor).not.toHaveBeenCalled();
  });
});
