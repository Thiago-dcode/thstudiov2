/**
 * Plan AC-28 / AC-29: the three thumbnail-queue methods of QueueHelper enqueue through the shared
 * message producer (`jobProducer()`), on the one `mediaThumbnailQueue` handle, with the same job
 * names and options as before, mapped to EnqueueOptions, and the caller's carrier as `trace`.
 */
const producer = vi.hoisted(() => ({
  enqueue: vi.fn(async () => ({ id: 'j', queue: 'q', name: 'n' })),
  enqueueBulk: vi.fn(async () => []),
  close: vi.fn(async () => undefined),
}));
vi.mock('@repo/messaging/config/messaging', () => ({
  jobProducer: () => producer,
  jobConsumer: vi.fn(),
  closeMessaging: vi.fn(),
  messaging: vi.fn(),
}));
const queueCtor = vi.hoisted(() => vi.fn());
vi.mock('bullmq', () => ({
  Queue: vi.fn().mockImplementation(function (name: string) {
    queueCtor(name);
    return { add: vi.fn(), addBulk: vi.fn(), close: vi.fn(), name, on: vi.fn() };
  }),
  QueueEvents: vi.fn(),
}));
vi.mock('@repo/common-lib/config', () => ({
  config: () => ({ redis: { url: 'redis://stub' } }),
}));
vi.mock('../critical-alert-mail', () => ({ criticalAlertMail: vi.fn().mockResolvedValue(undefined) }));

import {
  JOB_DELETE_REPLACED_MEDIA_OBJECT,
  JOB_REGENERATE_MEDIA_THUMBNAIL,
  JOB_SET_VIDEO_THUMBNAIL,
  MEDIA_THUMBNAIL_QUEUE,
} from '@repo/common-lib/constants/queues';
import { QueueHelper } from '../queue-helper';
import { mediaThumbnailQueue } from '../media-thumbnail-queue';
import type { LogTraceCarrier } from '@repo/messaging/utils/job-trace';

const carrier: LogTraceCarrier = { service: 'api', id: 'REQ-1' };

describe('QueueHelper thumbnail methods through the message producer', () => {
  beforeEach(() => {
    producer.enqueue.mockClear();
    producer.enqueueBulk.mockClear();
    queueCtor.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('AC-28: mediaThumbnailQueue is a queue handle named MEDIA_THUMBNAIL_QUEUE', () => {
    expect(mediaThumbnailQueue.name).toBe(MEDIA_THUMBNAIL_QUEUE);
  });

  it('AC-29: createRegenerateMediaThumbnailJobs enqueues in bulk with jobId per media, 3 attempts, exponential 1000, removeOnComplete/Fail', async () => {
    await QueueHelper.createRegenerateMediaThumbnailJobs([{ media_id: 1 }, { media_id: 2 }] as any, carrier);

    expect(producer.enqueueBulk).toHaveBeenCalledTimes(1);
    const [queue, jobs, bulkOptions] = producer.enqueueBulk.mock.calls[0] as unknown as [any, any[], any];
    expect(queue).toBe(mediaThumbnailQueue);
    expect(jobs).toHaveLength(2);
    jobs.forEach((job, i) => {
      expect(job.name).toBe(JOB_REGENERATE_MEDIA_THUMBNAIL);
      expect(job.payload).toEqual({ media_id: i + 1 });
      expect(job.options).toEqual({
        jobId: `regenerate-media-thumbnail-${i + 1}`,
        attempts: 3,
        backoff: { type: 'exponential', delayMs: 1000 },
        removeOnComplete: true,
        removeOnFail: true,
      });
    });
    expect(bulkOptions).toMatchObject({ trace: carrier });
    expect(queueCtor).not.toHaveBeenCalled();
  });

  it('AC-29: createRegenerateMediaThumbnailJob (single) goes through the same bulk path', async () => {
    await QueueHelper.createRegenerateMediaThumbnailJob({ media_id: 9 } as any, carrier);
    const [queue, jobs] = producer.enqueueBulk.mock.calls[0] as unknown as [any, any[]];
    expect(queue).toBe(mediaThumbnailQueue);
    expect(jobs[0].options.jobId).toBe('regenerate-media-thumbnail-9');
  });

  it('AC-29: an empty regenerate batch enqueues nothing', async () => {
    await QueueHelper.createRegenerateMediaThumbnailJobs([], carrier);
    expect(producer.enqueueBulk).not.toHaveBeenCalled();
  });

  it('AC-29/AC-8: createSetVideoThumbnailJob enqueues the payload (with seq) with a per-enqueue jobId, 6 attempts, exponential 3000', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_234_567);
    const dto = { media_id: 5, user_id: 3, thumbnail_time_seconds: 2, seq: 4 } as any;

    await QueueHelper.createSetVideoThumbnailJob(dto, carrier);

    expect(producer.enqueue).toHaveBeenCalledTimes(1);
    const [queue, name, payload, options] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue).toBe(mediaThumbnailQueue);
    expect(name).toBe(JOB_SET_VIDEO_THUMBNAIL);
    expect(payload).toEqual(dto);
    expect(payload.seq).toBe(4);
    expect(options).toEqual({
      jobId: 'set-video-thumbnail-5-1234567',
      attempts: 6,
      backoff: { type: 'exponential', delayMs: 3000 },
      removeOnComplete: true,
      removeOnFail: true,
      trace: carrier,
    });
    expect(queueCtor).not.toHaveBeenCalled();
  });

  it('AC-29: createDeleteReplacedMediaObjectJob enqueues with a unique jobId, delayMs, 3 attempts, exponential 1000', async () => {
    const dto = { media_id: 8, key: 'u/1/old.webp' } as any;

    await QueueHelper.createDeleteReplacedMediaObjectJob(dto, 60_000, carrier);
    await QueueHelper.createDeleteReplacedMediaObjectJob(dto, 60_000, carrier);

    const [queue, name, payload, options] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue).toBe(mediaThumbnailQueue);
    expect(name).toBe(JOB_DELETE_REPLACED_MEDIA_OBJECT);
    expect(payload).toEqual(dto);
    expect(options).toMatchObject({
      delayMs: 60_000,
      attempts: 3,
      backoff: { type: 'exponential', delayMs: 1000 },
      removeOnComplete: true,
      removeOnFail: true,
      trace: carrier,
    });
    expect(options.jobId).toMatch(/^delete-replaced-media-object-8-.+/);
    const second = (producer.enqueue.mock.calls[1] as unknown as [any, string, any, any])[3];
    expect(second.jobId).not.toBe(options.jobId);
    expect(queueCtor).not.toHaveBeenCalled();
  });

  it('AC-29: without a carrier the methods pass an empty trace', async () => {
    await QueueHelper.createSetVideoThumbnailJob({ media_id: 5, seq: 1 } as any);
    expect((producer.enqueue.mock.calls[0] as unknown as [any, string, any, any])[3].trace).toEqual({});
  });
});
