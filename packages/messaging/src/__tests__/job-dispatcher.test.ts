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
vi.mock('@repo/common-lib/config', () => ({
  config: () => ({ redis: { url: 'redis://stub' } }),
}));

import { EDGE_PURGE_DEBOUNCE_MS } from '@repo/common-lib/constants/edge-cache';
import {
  AI_QUEUE,
  EDGE_CACHE_QUEUE,
  JOB_GENERATE_SINGLE_ENTITY_METADATA,
  JOB_PURGE_ARTIST_EDGE_CACHE,
  JOB_PURGE_HOMEPAGE_EDGE_CACHE,
  MAIL_QUEUE,
  SINGLE_ENTITY_METADATA_DEBOUNCE_MS,
} from '../queues';
import { JobDispatcher } from '../job-dispatcher';
import { toStoredJobOptions } from '../services/message-service/adapters/in-memory/store';

describe('JobDispatcher.createPurgeHomepageEdgeCacheJob', () => {
  beforeEach(() => {
    producer.enqueue.mockReset().mockResolvedValue({ id: 'j', queue: EDGE_CACHE_QUEUE, name: JOB_PURGE_HOMEPAGE_EDGE_CACHE });
    queueCtor.mockClear();
  });

  it('AC-8: one global debounce on the edge-cache queue, with retries', async () => {
    await JobDispatcher.createPurgeHomepageEdgeCacheJob({ portfolio_id: 5 });

    expect(queueCtor).not.toHaveBeenCalled();
    const [queue, name, data, opts] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue.name).toBe(EDGE_CACHE_QUEUE);
    expect(name).toBe(JOB_PURGE_HOMEPAGE_EDGE_CACHE);
    expect(data).toEqual({ portfolio_id: 5 });
    expect(opts).toEqual(
      expect.objectContaining({
        delayMs: EDGE_PURGE_DEBOUNCE_MS,
        deduplication: { id: 'edge-purge-homepage', ttlMs: EDGE_PURGE_DEBOUNCE_MS, extend: true, replace: true },
        attempts: 4,
        backoff: { type: 'exponential', delayMs: 20_000 },
        removeOnComplete: true,
        removeOnFail: true,
      }),
    );
  });

  it('AC-8: every enqueue gets its own job id, never the dedup id', async () => {
    await JobDispatcher.createPurgeHomepageEdgeCacheJob({});
    await JobDispatcher.createPurgeHomepageEdgeCacheJob({});

    const [first, second] = (producer.enqueue.mock.calls as unknown as [any, string, any, any][]).map(([, , , opts]) => opts.jobId as string);
    expect(first).toMatch(/^edge-purge-homepage-.+/);
    expect(second).toMatch(/^edge-purge-homepage-.+/);
    expect(first).not.toBe(second);
    expect(first).not.toBe('edge-purge-homepage');
  });

  it('AC-8: propagates producer failures without opening a direct Queue', async () => {
    producer.enqueue.mockRejectedValueOnce(new Error('redis down'));

    await expect(JobDispatcher.createPurgeHomepageEdgeCacheJob({})).rejects.toThrow('redis down');
    expect(queueCtor).not.toHaveBeenCalled();
  });
});

describe('JobDispatcher.createPurgeArtistEdgeCacheJob', () => {
  beforeEach(() => {
    producer.enqueue.mockReset().mockResolvedValue({ id: 'j', queue: EDGE_CACHE_QUEUE, name: JOB_PURGE_ARTIST_EDGE_CACHE });
    queueCtor.mockClear();
  });

  it('debounces per artist with deduplication, on the edge-cache queue', async () => {
    await JobDispatcher.createPurgeArtistEdgeCacheJob({ user_id: 7, usernames: ['ana'] });

    expect(queueCtor).not.toHaveBeenCalled();
    const [queue, name, data, opts] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue.name).toBe(EDGE_CACHE_QUEUE);
    expect(name).toBe(JOB_PURGE_ARTIST_EDGE_CACHE);
    expect(data).toEqual({ user_id: 7, usernames: ['ana'] });
    expect(opts).toEqual(
      expect.objectContaining({
        delayMs: EDGE_PURGE_DEBOUNCE_MS,
        deduplication: {
          id: 'edge-purge-artist-7',
          // Equal to the delay: the key has expired by the time the job can be active, so a
          // trigger during an active purge creates a new job instead of being dropped.
          ttlMs: EDGE_PURGE_DEBOUNCE_MS,
          extend: true,
          replace: true,
        },
        attempts: 4,
        backoff: { type: 'exponential', delayMs: 20_000 },
        removeOnComplete: true,
        removeOnFail: true,
      }),
    );
  });

  it('gives every enqueue its own job id, never the deterministic one', async () => {
    await JobDispatcher.createPurgeArtistEdgeCacheJob({ user_id: 7 });
    await JobDispatcher.createPurgeArtistEdgeCacheJob({ user_id: 7 });

    const [first, second] = (producer.enqueue.mock.calls as unknown as [any, string, any, any][]).map(([, , , opts]) => opts.jobId as string);
    expect(first).toMatch(/^edge-purge-artist-7-/);
    expect(second).toMatch(/^edge-purge-artist-7-/);
    expect(first).not.toBe(second);
    expect(first).not.toBe('edge-purge-artist-7');
  });

  it('propagates producer failures without opening a direct Queue', async () => {
    producer.enqueue.mockRejectedValueOnce(new Error('redis down'));

    await expect(JobDispatcher.createPurgeArtistEdgeCacheJob({ user_id: 7 })).rejects.toThrow('redis down');
    expect(queueCtor).not.toHaveBeenCalled();
  });
});

describe('JobDispatcher.createMailJob', () => {
  beforeEach(() => {
    producer.enqueue.mockReset().mockResolvedValue({ id: 'j', queue: MAIL_QUEUE, name: 'ERROR500MAIL' });
    queueCtor.mockClear();
  });

  const job = { name: 'ERROR500MAIL', payload: { message: 'm', options: {} } } as any;

  it('AC-20: passes deduplication into the job options when given', async () => {
    await JobDispatcher.createMailJob(job, { deduplication: { id: 'critical-alert:abc', ttl: 900000 } });
    const [queue, name, data, opts] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue.name).toBe(MAIL_QUEUE);
    expect(name).toBe('ERROR500MAIL');
    expect(data).toEqual(job.payload);
    expect(opts.deduplication).toEqual({ id: 'critical-alert:abc', ttlMs: 900000 });
    expect(opts.attempts).toBe(3);
  });

  it('routes all mail enqueues through the shared jobProducer without constructing a direct Queue', async () => {
    await JobDispatcher.createMailJob(job);
    await JobDispatcher.createMailJob(job);
    await JobDispatcher.createMailJob(job, { deduplication: { id: 'x', ttl: 1 } });
    expect(queueCtor).not.toHaveBeenCalled();
    expect(producer.enqueue).toHaveBeenCalledTimes(3);
  });

  it('AC-20: callers without options are unchanged (no deduplication key)', async () => {
    await JobDispatcher.createMailJob(job);
    const opts = (producer.enqueue.mock.calls[0] as unknown as [any, string, any, any])[3];
    expect('deduplication' in opts).toBe(false);
    expect(opts).toEqual(expect.objectContaining({ priority: 10, removeOnComplete: true, attempts: 3 }));
    expect(opts.jobId).toMatch(/^mail-ERROR500MAIL-/);
  });
});

describe('JobDispatcher.createGenerateSingleEntityMetadataJob', () => {
  beforeEach(() => {
    producer.enqueue.mockReset().mockResolvedValue({ id: 'j', queue: AI_QUEUE, name: JOB_GENERATE_SINGLE_ENTITY_METADATA });
    queueCtor.mockClear();
  });

  it('maps legacy `{ delay }` to `delayMs` and prefers explicit `delayMs` when given', async () => {
    await JobDispatcher.createGenerateSingleEntityMetadataJob(
      { entity: 'portfolio', id: 4, user_id: 9 },
      { delay: SINGLE_ENTITY_METADATA_DEBOUNCE_MS },
    );
    await JobDispatcher.createGenerateSingleEntityMetadataJob(
      { entity: 'portfolio', id: 4, user_id: 9 },
      { delayMs: 5_000, delay: 1_000 },
    );

    const [queue, name, payload, firstOpts] = producer.enqueue.mock.calls[0] as unknown as [any, string, any, any];
    expect(queue.name).toBe(AI_QUEUE);
    expect(name).toBe(JOB_GENERATE_SINGLE_ENTITY_METADATA);
    expect(payload).toEqual({ entity: 'portfolio', id: 4, user_id: 9 });
    expect(firstOpts).toMatchObject({
      jobId: 'single-entity-metadata-portfolio-4',
      delayMs: SINGLE_ENTITY_METADATA_DEBOUNCE_MS,
      priority: 20,
      removeOnComplete: true,
      removeOnFail: true,
      attempts: 3,
      backoff: { type: 'exponential', delayMs: 1000 },
    });
    expect('delay' in firstOpts).toBe(false);

    const secondOpts = (producer.enqueue.mock.calls[1] as unknown as [any, string, any, any])[3];
    expect(secondOpts.delayMs).toBe(5_000);
    expect(queueCtor).not.toHaveBeenCalled();
  });
});

describe('toStoredJobOptions rich deduplication mapping', () => {
  it('maps deduplication ttlMs, extend and replace to the stored BullMQ-shaped options', () => {
    expect(
      toStoredJobOptions({
        delayMs: 30_000,
        deduplication: { id: 'edge-purge-homepage', ttlMs: 30_000, extend: true, replace: true },
      }),
    ).toEqual({
      delay: 30_000,
      deduplication: { id: 'edge-purge-homepage', ttl: 30_000, extend: true, replace: true },
    });
  });
});
