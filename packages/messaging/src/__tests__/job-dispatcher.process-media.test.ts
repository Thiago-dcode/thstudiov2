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

import { JOB_PROCESS_MEDIA, MEDIA_QUEUE, MEDIA_VIDEO_QUEUE } from '../queues';
import type { MediaJobDto } from '@repo/common-lib/types/media';
import { JobDispatcher } from '../job-dispatcher';

const dto = (media_type: string) => ({
  media: { id: 7, media_type },
  source: { original_key: 'originals/u/m/up', media_path: 'users/u/media/m/file' },
}) as unknown as MediaJobDto;

describe('JobDispatcher.createProcessMediaJob', () => {
  beforeEach(() => {
    producer.enqueue.mockReset().mockResolvedValue({ id: 'j', queue: 'q', name: JOB_PROCESS_MEDIA });
    queueCtor.mockClear();
  });

  it.each([
    ['VIDEO', MEDIA_VIDEO_QUEUE],
    ['IMAGE', MEDIA_QUEUE],
    ['GIF', MEDIA_QUEUE],
  ])('sends %s to the %s queue, with the same job name and id', async (mediaType, queueName) => {
    await JobDispatcher.createProcessMediaJob(dto(mediaType));

    expect(queueCtor).not.toHaveBeenCalled();
    expect(producer.enqueue).toHaveBeenCalledTimes(1);
    const [queue, name, , opts] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue.name).toBe(queueName);
    expect(name).toBe(JOB_PROCESS_MEDIA);
    expect(opts).toEqual(expect.objectContaining({ jobId: 'process-media-7', attempts: 3 }));
  });
});
