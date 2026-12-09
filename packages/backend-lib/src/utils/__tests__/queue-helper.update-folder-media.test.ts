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

import { JOB_UPDATE_FOLDER_MEDIA, MEDIA_FOLDER_UPDATE_QUEUE } from '@repo/common-lib/constants/queues';
import { QueueHelper } from '../queue-helper';

const DTO = { batch_id: 900, update: { is_active: false } };

describe('QueueHelper.createUpdateFolderMediaJob', () => {
  beforeEach(() => {
    add.mockReset().mockResolvedValue(undefined);
    close.mockReset().mockResolvedValue(undefined);
    queueNames.length = 0;
  });

  it('AC-2: one job on the media-folder-update queue, named update-folder-media, with the payload as sent', async () => {
    await QueueHelper.createUpdateFolderMediaJob(DTO);

    expect(queueNames).toEqual([MEDIA_FOLDER_UPDATE_QUEUE]);
    expect(add).toHaveBeenCalledTimes(1);
    const [name, data] = add.mock.calls[0];
    expect(name).toBe(JOB_UPDATE_FOLDER_MEDIA);
    expect(data).toEqual(DTO);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('AC-2: the queue and job names match the plan', () => {
    expect(MEDIA_FOLDER_UPDATE_QUEUE).toBe('media-folder-update');
    expect(JOB_UPDATE_FOLDER_MEDIA).toBe('update-folder-media');
  });

  it('AC-14: attempted once (no retry, no backoff), removed on complete and on fail', async () => {
    await QueueHelper.createUpdateFolderMediaJob(DTO);

    const opts = add.mock.calls[0][2];
    expect(opts).toEqual(expect.objectContaining({ attempts: 1, removeOnComplete: true, removeOnFail: true }));
    expect(opts.backoff).toBeUndefined();
  });

  it('AC-2: two identical enqueues get two distinct jobIds, both scoped to the batch', async () => {
    await QueueHelper.createUpdateFolderMediaJob(DTO);
    await QueueHelper.createUpdateFolderMediaJob(DTO);

    const [first, second] = add.mock.calls.map((call) => call[2].jobId as string);
    expect(first).toMatch(/^update-folder-media-900-/);
    expect(second).toMatch(/^update-folder-media-900-/);
    expect(first).not.toBe(second);
  });

  it('AC-2: carries the trace id of the caller into the job', async () => {
    await QueueHelper.createUpdateFolderMediaJob(DTO, { service: 'api', id: () => 'trace-xyz' });

    const opts = add.mock.calls[0][2];
    expect(JSON.parse(opts.telemetry.metadata)).toEqual({ v: 1, id: 'trace-xyz' });
  });

  it('a failed enqueue rejects and still closes the queue', async () => {
    add.mockRejectedValue(new Error('redis down'));

    await expect(QueueHelper.createUpdateFolderMediaJob(DTO)).rejects.toThrow('redis down');
    expect(close).toHaveBeenCalledTimes(1);
  });
});
