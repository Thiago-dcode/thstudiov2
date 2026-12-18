import { BACKUP_QUEUE, LOG_QUEUE, MEDIA_QUEUE, MEDIA_THUMBNAIL_QUEUE, MEDIA_VIDEO_QUEUE } from '@repo/common-lib/constants/queues';
import { defineQueue } from '@repo/backend-lib/services/message-service';
import { applyGlobalConcurrency, MEDIA_JOB_LOCK_MS, queueConcurrency, queueGlobalConcurrency } from '../concurrency';

describe('queueConcurrency (per process)', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('AC-22: uses the defaults: images 4, videos 1, thumbnails 2, anything unlisted 1', () => {
    vi.stubEnv('MEDIA_IMAGE_CONCURRENCY', '');
    vi.stubEnv('MEDIA_VIDEO_CONCURRENCY', '');
    vi.stubEnv('MEDIA_THUMBNAIL_CONCURRENCY', '');
    expect(queueConcurrency(MEDIA_QUEUE)).toBe(4);
    expect(queueConcurrency(MEDIA_VIDEO_QUEUE)).toBe(1);
    expect(queueConcurrency(MEDIA_THUMBNAIL_QUEUE)).toBe(2);
    expect(queueConcurrency(BACKUP_QUEUE)).toBe(1);
  });

  it('AC-22: reads a positive whole number from env', () => {
    vi.stubEnv('MEDIA_IMAGE_CONCURRENCY', '8');
    vi.stubEnv('MEDIA_THUMBNAIL_CONCURRENCY', '3');
    expect(queueConcurrency(MEDIA_QUEUE)).toBe(8);
    expect(queueConcurrency(MEDIA_THUMBNAIL_QUEUE)).toBe(3);
  });

  it.each(['0', '-1', '2.5', 'four'])('falls back on an invalid env value (%s), which the driver would refuse', (value) => {
    vi.stubEnv('MEDIA_IMAGE_CONCURRENCY', value);
    expect(queueConcurrency(MEDIA_QUEUE)).toBe(4);
  });
});

describe('applyGlobalConcurrency (all instances)', () => {
  it('AC-22: no queue has a fleet-wide limit, thumbnails included (the per-media lock serialises them)', () => {
    expect(queueGlobalConcurrency(MEDIA_THUMBNAIL_QUEUE)).toBeUndefined();
    expect(queueGlobalConcurrency(MEDIA_QUEUE)).toBeUndefined();
  });

  it('AC-23/AC-53: sets every consumed queue to its global limit through the admin port, undefined (clear) for all five today', async () => {
    const admin = { setGlobalConcurrency: vi.fn().mockResolvedValue(undefined) };
    const defs = [MEDIA_QUEUE, MEDIA_VIDEO_QUEUE, BACKUP_QUEUE, LOG_QUEUE, MEDIA_THUMBNAIL_QUEUE].map((name) => defineQueue(name));

    await applyGlobalConcurrency(admin, defs);

    expect(admin.setGlobalConcurrency).toHaveBeenCalledTimes(5);
    expect(admin.setGlobalConcurrency.mock.calls).toEqual(defs.map((def) => [def, undefined]));
  });

  it('AC-53: runs the queues in parallel and rejects when one fails', async () => {
    let inFlight = 0;
    let peak = 0;
    const admin = {
      setGlobalConcurrency: vi.fn(async (def: { name: string }) => {
        peak = Math.max(peak, ++inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
        if (def.name === LOG_QUEUE) throw new Error('redis down');
      }),
    };
    await expect(applyGlobalConcurrency(admin, [defineQueue(MEDIA_QUEUE), defineQueue(LOG_QUEUE)])).rejects.toThrow('redis down');
    expect(peak).toBe(2);
  });

  it('AC-50: the 10-minute lock window', () => {
    expect(MEDIA_JOB_LOCK_MS).toBe(600_000);
  });
});
