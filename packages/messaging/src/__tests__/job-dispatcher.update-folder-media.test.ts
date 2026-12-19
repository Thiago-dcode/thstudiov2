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

import { JOB_UPDATE_FOLDER_MEDIA, MEDIA_FOLDER_UPDATE_QUEUE } from '../queues';
import { JobDispatcher } from '../job-dispatcher';

const DTO = { batch_id: 900, update: { is_active: false } };

describe('JobDispatcher.createUpdateFolderMediaJob', () => {
  beforeEach(() => {
    producer.enqueue.mockReset().mockResolvedValue({
      id: 'j',
      queue: MEDIA_FOLDER_UPDATE_QUEUE,
      name: JOB_UPDATE_FOLDER_MEDIA,
    });
    queueCtor.mockClear();
  });

  it('AC-2: one job on the media-folder-update queue, named update-folder-media, with the payload as sent', async () => {
    await JobDispatcher.createUpdateFolderMediaJob(DTO);

    expect(queueCtor).not.toHaveBeenCalled();
    expect(producer.enqueue).toHaveBeenCalledTimes(1);
    const [queue, name, data] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue.name).toBe(MEDIA_FOLDER_UPDATE_QUEUE);
    expect(name).toBe(JOB_UPDATE_FOLDER_MEDIA);
    expect(data).toEqual(DTO);
  });

  it('AC-2: the queue and job names match the plan', () => {
    expect(MEDIA_FOLDER_UPDATE_QUEUE).toBe('media-folder-update');
    expect(JOB_UPDATE_FOLDER_MEDIA).toBe('update-folder-media');
  });

  it('AC-14: attempted once (no retry, no backoff), removed on complete and on fail', async () => {
    await JobDispatcher.createUpdateFolderMediaJob(DTO);

    const opts = (producer.enqueue.mock.calls[0] as unknown as [any, string, any, any])[3];
    expect(opts).toEqual(expect.objectContaining({ attempts: 1, removeOnComplete: true, removeOnFail: true }));
    expect(opts.backoff).toBeUndefined();
  });

  it('AC-2: two identical enqueues get two distinct jobIds, both scoped to the batch', async () => {
    await JobDispatcher.createUpdateFolderMediaJob(DTO);
    await JobDispatcher.createUpdateFolderMediaJob(DTO);

    const [first, second] = (producer.enqueue.mock.calls as unknown as [any, string, any, any][]).map((call) => call[3].jobId as string);
    expect(first).toMatch(/^update-folder-media-900-/);
    expect(second).toMatch(/^update-folder-media-900-/);
    expect(first).not.toBe(second);
  });

  it('AC-2: carries the trace carrier of the caller into the job', async () => {
    const carrier = { service: 'api' as const, id: () => 'trace-xyz' };
    await JobDispatcher.createUpdateFolderMediaJob(DTO, carrier);

    const opts = (producer.enqueue.mock.calls[0] as unknown as [any, string, any, any])[3];
    expect(opts.trace).toBe(carrier);
  });

  it('a failed enqueue rejects without opening a direct Queue', async () => {
    producer.enqueue.mockRejectedValueOnce(new Error('redis down'));

    await expect(JobDispatcher.createUpdateFolderMediaJob(DTO)).rejects.toThrow('redis down');
    expect(queueCtor).not.toHaveBeenCalled();
  });
});
