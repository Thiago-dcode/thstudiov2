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

import { JOB_DELETE_USER_FOLDER, USER_FOLDERS_QUEUE } from '@repo/common-lib/constants/queues';
import { QueueHelper } from '../queue-helper';

const DTO = { batch_id: 610, user_public_id: 'user-public-uuid' };

describe('QueueHelper.createDeleteUserFolderJob', () => {
  beforeEach(() => {
    add.mockReset().mockResolvedValue(undefined);
    close.mockReset().mockResolvedValue(undefined);
    queueNames.length = 0;
  });

  it('round 3: one job on the user-folders queue with { batch_id, user_public_id } and the jobId delete-user-folder-${batch_id}', async () => {
    await QueueHelper.createDeleteUserFolderJob(DTO);

    expect(queueNames).toEqual([USER_FOLDERS_QUEUE]);
    expect(add).toHaveBeenCalledTimes(1);
    const [name, data, opts] = add.mock.calls[0];
    expect(name).toBe(JOB_DELETE_USER_FOLDER);
    expect(data).toEqual(DTO);
    expect(opts).toEqual(
      expect.objectContaining({
        jobId: 'delete-user-folder-610',
        priority: 10,
        removeOnComplete: true,
        removeOnFail: true,
        attempts: 3,
        backoff: { type: 'exponential', delay: 1000 },
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('round 3: the jobId is per batch: a second delete of the same folder (new batch) gets a new id, the same batch the same id', async () => {
    await QueueHelper.createDeleteUserFolderJob(DTO);
    await QueueHelper.createDeleteUserFolderJob({ ...DTO, batch_id: 611 });
    await QueueHelper.createDeleteUserFolderJob(DTO);

    expect(add.mock.calls.map((call) => call[2].jobId)).toEqual([
      'delete-user-folder-610',
      'delete-user-folder-611',
      'delete-user-folder-610',
    ]);
  });

  it('AC-11: the queue and job names match the plan', () => {
    expect(USER_FOLDERS_QUEUE).toBe('user-folders');
    expect(JOB_DELETE_USER_FOLDER).toBe('delete-user-folder');
  });

  it('AC-11: carries the trace id of the caller into the job', async () => {
    await QueueHelper.createDeleteUserFolderJob(DTO, { service: 'api', id: () => 'trace-xyz' });

    const opts = add.mock.calls[0][2];
    expect(JSON.parse(opts.telemetry.metadata)).toEqual({ v: 1, id: 'trace-xyz' });
  });

  it('AC-11: a failed enqueue rejects and still closes the queue', async () => {
    add.mockRejectedValue(new Error('redis down'));

    await expect(QueueHelper.createDeleteUserFolderJob(DTO)).rejects.toThrow('redis down');

    expect(close).toHaveBeenCalledTimes(1);
  });
});
