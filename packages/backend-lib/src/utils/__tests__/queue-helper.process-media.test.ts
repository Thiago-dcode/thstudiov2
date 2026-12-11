const add = vi.hoisted(() => (vi.fn()));
const queueNames: string[] = vi.hoisted(() => ([]));

// No Redis: every `new Queue` is a stub recording what was added to it.
vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(function (name: string) {
    queueNames.push(name);
    return { add, close: vi.fn(), addBulk: vi.fn(), name };
  }),
  QueueEvents: vi.fn(),
}));
vi.mock('@repo/common-lib/config', () => ({
  config: () => ({ redis: { url: 'redis://stub' } }),
}));

import { JOB_PROCESS_MEDIA, MEDIA_QUEUE, MEDIA_VIDEO_QUEUE } from '@repo/common-lib/constants/queues';
import type { MediaJobDto } from '@repo/common-lib/types/media';
import { QueueHelper } from '../queue-helper';

const dto = (media_type: string) => ({
  media: { id: 7, media_type },
  source: { original_key: 'originals/u/m/up', media_path: 'users/u/media/m/file' },
}) as unknown as MediaJobDto;

describe('QueueHelper.createProcessMediaJob', () => {
  beforeEach(() => {
    add.mockReset().mockResolvedValue(undefined);
    queueNames.length = 0;
  });

  it.each([
    ['VIDEO', MEDIA_VIDEO_QUEUE],
    ['IMAGE', MEDIA_QUEUE],
    ['GIF', MEDIA_QUEUE],
  ])('sends %s to the %s queue, with the same job name and id', async (mediaType, queue) => {
    await QueueHelper.createProcessMediaJob(dto(mediaType));

    expect(queueNames).toEqual([queue]);
    expect(add).toHaveBeenCalledTimes(1);
    const [name, , opts] = add.mock.calls[0];
    expect(name).toBe(JOB_PROCESS_MEDIA);
    expect(opts).toEqual(expect.objectContaining({ jobId: 'process-media-7', attempts: 3 }));
  });
});
