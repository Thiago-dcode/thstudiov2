import { JOB_PURGE_ARTIST_EDGE_CACHE, JOB_PURGE_HOMEPAGE_EDGE_CACHE } from '@repo/common-lib/constants/queues';
import { logBuffer, type LogEntry } from '@repo/logging/config/logging';
import { edgeCacheQueue } from '@repo/messaging/queues';
import { UnrecoverableJobError } from '@repo/messaging/services/message-service';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { createMemoryMessaging, eventually, startQueueConsumer, storedJob } from 'src/common/testing/memory-messaging';
import { EdgeCacheProcessor } from '../edge-cache.processor';
import { EdgeCacheService, type EdgePurgeTarget } from '../edge-cache.service';

/**
 * AC-20: a purge that finds no slot is delayed with `DeferJobError`, without spending an attempt,
 * and runs again after the delay. Runs the real processor on the in-memory adapter, with a few
 * milliseconds as the slot delay.
 */
const TARGET: EdgePurgeTarget = { host: 'a11studio.com', zoneId: 'zone', token: 'token' };
const RETRY_IN_MS = 40;

const setup = (denials: number) => {
  const logger = { name: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn() };
  logger.name.mockReturnValue(logger);
  const service = new EdgeCacheService(consoleRequestService(logger as never));
  vi.spyOn(service, 'purgeTarget').mockReturnValue(TARGET);
  const purgePrefixes = vi.spyOn(service, 'purgePrefixes').mockResolvedValue(undefined as never);
  const purgeFiles = vi.spyOn(service, 'purgeFiles').mockResolvedValue({ http_status: 200, duration_ms: 1, cf_ray: 'r' } as never);
  let remaining = denials;
  const ledger = {
    lastPurgedAt: vi.fn().mockResolvedValue(null),
    markPurged: vi.fn().mockResolvedValue(undefined),
    takeSlots: vi.fn(async () => (remaining-- > 0 ? { ok: false as const, retryInMs: RETRY_IN_MS } : { ok: true as const })),
  };
  const processor = new EdgeCacheProcessor(
    service,
    { findByIdCompact: vi.fn().mockResolvedValue({ id: 5, username: 'jane-doe' }) } as never,
    { findReservedByUser: vi.fn().mockResolvedValue([]) } as never,
    consoleRequestService(logger as never),
    ledger as never,
    { deleteCached: vi.fn().mockResolvedValue(undefined) } as never,
  );
  return { processor, ledger, purgePrefixes, purgeFiles };
};

describe('AC-20: edge purge deferral on the message service', () => {
  let messaging: ReturnType<typeof createMemoryMessaging>;
  let stop: (() => Promise<void>) | undefined;

  beforeEach(() => {
    messaging = createMemoryMessaging();
  });
  afterEach(async () => {
    await stop?.();
    await messaging.producer.close();
    vi.restoreAllMocks();
  });

  it.each([
    ['artist', JOB_PURGE_ARTIST_EDGE_CACHE, { user_id: 5 }, 'purgePrefixes'],
    ['homepage', JOB_PURGE_HOMEPAGE_EDGE_CACHE, {}, 'purgeFiles'],
  ] as const)(
    'a %s purge without a slot is delayed, keeps its attempt, and purges once after the delay',
    async (_label, name, payload, purgeCall) => {
      const { processor, ledger, ...calls } = setup(2);
      const started = startQueueConsumer(processor, messaging);
      stop = started.stop;

      // One attempt only: were a deferral to spend it, the job would fail at the first denial.
      const { id } = await messaging.producer.enqueue(edgeCacheQueue, name, payload as never, { attempts: 1 });
      await eventually(() => storedJob(messaging, edgeCacheQueue.name, id!)?.state === 'completed', 3_000);

      const job = storedJob(messaging, edgeCacheQueue.name, id!);
      expect(ledger.takeSlots).toHaveBeenCalledTimes(3);
      expect(job.attemptsMade).toBe(1);
      expect(calls[purgeCall]).toHaveBeenCalledTimes(1);
    },
  );

  it('AC-20: an UnrecoverableJobError fails the job at once, attempts left or not, with one permanent-failure line', async () => {
    const lines: LogEntry[] = [];
    vi.spyOn(logBuffer, 'add').mockImplementation((_ctx, entry) => void lines.push(entry));
    const { processor, purgePrefixes } = setup(0);
    purgePrefixes.mockRejectedValue(new UnrecoverableJobError('Cloudflare purge rejected (HTTP 403)'));
    stop = startQueueConsumer(processor, messaging).stop;

    const { id } = await messaging.producer.enqueue(edgeCacheQueue, JOB_PURGE_ARTIST_EDGE_CACHE, { user_id: 5 } as never, { attempts: 5 });
    await eventually(() => lines.some((line) => line.message === 'Job failed permanently'));

    expect(storedJob(messaging, edgeCacheQueue.name, id!)).toMatchObject({ state: 'failed', attemptsMade: 1 });
    expect(purgePrefixes).toHaveBeenCalledTimes(1);
    expect(lines.filter((line) => line.message === 'Job failed permanently')).toHaveLength(1);
    expect(lines.filter((line) => line.message === 'Job attempt failed')).toHaveLength(0);
  });
});
