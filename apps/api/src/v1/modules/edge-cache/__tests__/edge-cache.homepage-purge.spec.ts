import type { Mock } from 'vitest';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { DeferJobError, UnrecoverableJobError } from '@repo/messaging/services/message-service';
import { EDGE_HTML_MAX_STALE_MS } from '@repo/common-lib/constants/edge-cache';
import { JOB_PURGE_ARTIST_EDGE_CACHE, JOB_PURGE_HOMEPAGE_EDGE_CACHE } from '@repo/common-lib/constants/queues';
import { EDGE_PURGE_COVER_SKEW_MS, EdgeCacheProcessor } from '../edge-cache.processor';
import { EdgeCacheService, EdgePurgeTarget } from '../edge-cache.service';
import { runHandler } from 'src/common/testing/message-job';

const TOKEN = 'cf-test-token-should-never-be-logged';
const TARGET: EdgePurgeTarget = { host: 'a11studio.com', zoneId: 'zone-123', token: TOKEN };
const FILES = ['https://a11studio.com/', 'https://a11studio.com/es', 'https://a11studio.com/pt'];

const buildLogger = () => {
  const logger = { name: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), success: vi.fn() };
  logger.name.mockReturnValue(logger);
  return logger;
};

const build = ({
  target = TARGET as EdgePurgeTarget | { skip: string },
  lastPurgedAt = null as number | null,
  slot = { ok: true } as object,
  deleteRejects = false,
} = {}) => {
  const logger = buildLogger();
  const edgeCacheService = new EdgeCacheService(consoleRequestService(logger as never));
  vi.spyOn(edgeCacheService, 'purgeTarget').mockReturnValue(target);
  const calls: string[] = [];
  const purgeFiles = vi.spyOn(edgeCacheService, 'purgeFiles').mockImplementation(async () => {
    calls.push('purge');
    return { http_status: 200, duration_ms: 3, cf_ray: 'ray-1' };
  });
  const purgePrefixes = vi.spyOn(edgeCacheService, 'purgePrefixes').mockResolvedValue(undefined as never);
  const userRepository = { findByIdCompact: vi.fn() };
  const usernameHistoryRepository = { findReservedByUser: vi.fn() };
  const ledger = {
    lastPurgedAt: vi.fn().mockResolvedValue(lastPurgedAt),
    markPurged: vi.fn(async () => {
      calls.push('mark');
    }),
    takeSlots: vi.fn().mockResolvedValue(slot),
  };
  const helpers = {
    deleteCached: vi.fn(async () => {
      calls.push('drop');
      if (deleteRejects) throw Object.assign(new Error('redis secret-detail'), { name: 'ReplyError' });
    }),
  };
  const processor = new EdgeCacheProcessor(
    edgeCacheService,
    userRepository as never,
    usernameHistoryRepository as never,
    consoleRequestService(logger as never),
    ledger as never,
    helpers as never,
  );
  return { processor, purgeFiles, purgePrefixes, logger, ledger, helpers, calls, userRepository };
};

const homepageJob = ({ ageMs = 5_000 } = {}) =>
  ({ name: JOB_PURGE_HOMEPAGE_EDGE_CACHE, data: { portfolio_id: 5 }, timestamp: Date.now() - ageMs }) as never;

describe('EdgeCacheProcessor: homepage purge job', () => {
  afterEach(() => vi.restoreAllMocks());

  it('AC-11f: drops the key, takes one slot, makes one purgeFiles call with the 3 URLs, then stamps the ledger', async () => {
    const { processor, purgeFiles, purgePrefixes, ledger, helpers, calls, logger } = build();

    await expect(runHandler(processor, homepageJob())).resolves.toEqual({ purged: true, files: 3, requests: 1 });

    expect(helpers.deleteCached).toHaveBeenCalledWith('portfolio-featured');
    expect(ledger.takeSlots).toHaveBeenCalledWith(1);
    expect(purgeFiles).toHaveBeenCalledTimes(1);
    expect(purgeFiles).toHaveBeenCalledWith(TARGET, FILES);
    expect(ledger.markPurged).toHaveBeenCalledTimes(1);
    expect(ledger.markPurged).toHaveBeenCalledWith('homepage', expect.any(Number));
    expect(calls).toEqual(['drop', 'purge', 'mark']);
    // AC-11g
    expect(purgePrefixes).not.toHaveBeenCalled();
    expect(logger.success).toHaveBeenCalledWith(
      'Homepage edge purge completed',
      expect.objectContaining({ files: 3, requests: 1, cf_ray: 'ray-1', portfolio_id: 5, operation: 'homepage-purge' }),
    );
    const logged = JSON.stringify([logger.info.mock.calls, logger.success.mock.calls, logger.error.mock.calls]);
    expect(logged).not.toContain(TOKEN);
  });

  it.each(['not canonical production origin', 'CLOUDFLARE_API_TOKEN missing', 'CLOUDFLARE_ZONE_ID missing'])(
    'AC-11a/b: gate skip (%s) still drops the key first, with no Cloudflare call and no slot',
    async (reason) => {
      const { processor, purgeFiles, purgePrefixes, ledger, helpers, logger } = build({ target: { skip: reason } });

      await expect(runHandler(processor, homepageJob())).resolves.toEqual({ purged: false, reason });

      expect(helpers.deleteCached).toHaveBeenCalledWith('portfolio-featured');
      expect(purgeFiles).not.toHaveBeenCalled();
      expect(purgePrefixes).not.toHaveBeenCalled();
      expect(ledger.takeSlots).not.toHaveBeenCalled();
      expect(ledger.markPurged).not.toHaveBeenCalled();
      expect(logger.info).toHaveBeenCalledWith(
        'Homepage edge purge skipped',
        expect.objectContaining({ reason, portfolio_id: 5, operation: 'homepage-purge' }),
      );
    },
  );

  it('AC-11a: a failing drop logs one error line with step and error_name, and the job continues', async () => {
    const { processor, purgeFiles, logger } = build({ deleteRejects: true });

    await expect(runHandler(processor, homepageJob())).resolves.toEqual({ purged: true, files: 3, requests: 1 });

    expect(purgeFiles).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      'Featured portfolio cache drop failed',
      expect.objectContaining({ step: 'redis-delete', error_name: 'ReplyError', portfolio_id: 5 }),
    );
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain('secret-detail');
  });

  it('AC-11c: a job older than the edge TTL is skipped as stale, after the drop, with no slot and no call', async () => {
    const { processor, purgeFiles, ledger, helpers } = build();

    await expect(runHandler(processor, homepageJob({ ageMs: EDGE_HTML_MAX_STALE_MS + 1_000 }))).resolves.toEqual({
      purged: false,
      reason: 'stale',
    });

    expect(helpers.deleteCached).toHaveBeenCalledTimes(1);
    expect(purgeFiles).not.toHaveBeenCalled();
    expect(ledger.takeSlots).not.toHaveBeenCalled();
  });

  it('AC-11d: skipped as covered when the homepage was purged after the trigger, reading the homepage scope', async () => {
    const triggeredAt = Date.now() - 20_000;
    const { processor, purgeFiles, ledger } = build({ lastPurgedAt: triggeredAt + EDGE_PURGE_COVER_SKEW_MS });

    vi.spyOn(Date, 'now').mockReturnValue(triggeredAt + 20_000);
    const job = { name: JOB_PURGE_HOMEPAGE_EDGE_CACHE, data: {}, timestamp: triggeredAt } as never;
    await expect(runHandler(processor, job)).resolves.toEqual({ purged: false, reason: 'covered' });

    expect(ledger.lastPurgedAt).toHaveBeenCalledWith('homepage');
    expect(purgeFiles).not.toHaveBeenCalled();
    expect(ledger.takeSlots).not.toHaveBeenCalled();
  });

  it('AC-11d: a trigger inside the skew margin of the last purge is still purged', async () => {
    const triggeredAt = Date.now() - 20_000;
    const { processor, purgeFiles } = build({ lastPurgedAt: triggeredAt + EDGE_PURGE_COVER_SKEW_MS - 1 });

    vi.spyOn(Date, 'now').mockReturnValue(triggeredAt + 20_000);
    const job = { name: JOB_PURGE_HOMEPAGE_EDGE_CACHE, data: {}, timestamp: triggeredAt } as never;
    await expect(runHandler(processor, job)).resolves.toMatchObject({ purged: true });
    expect(purgeFiles).toHaveBeenCalledTimes(1);
  });

  it('AC-11e: with no slot free it throws DeferJobError for the wait, no Cloudflare call', async () => {
    const { processor, purgeFiles, ledger } = build({ slot: { retryInMs: 12_000 } });

    const error = await runHandler(processor, homepageJob()).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(DeferJobError);
    expect((error as DeferJobError).delayMs).toBe(12_000);
    expect(purgeFiles).not.toHaveBeenCalled();
    expect(ledger.markPurged).not.toHaveBeenCalled();
  });

  it('AC-12: a retryable Cloudflare failure rethrows and does not stamp the ledger', async () => {
    const { processor, purgeFiles, ledger, logger } = build();
    purgeFiles.mockRejectedValue(new Error('Cloudflare purge failed, will retry (HTTP 503)'));

    await expect(runHandler(processor, homepageJob())).rejects.toThrow('HTTP 503');

    expect(ledger.markPurged).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('AC-12: an unrecoverable failure rethrows as is and does not stamp the ledger', async () => {
    const { processor, purgeFiles, ledger } = build();
    purgeFiles.mockRejectedValue(new UnrecoverableJobError('Cloudflare purge rejected (HTTP 403)'));

    await expect(runHandler(processor, homepageJob())).rejects.toBeInstanceOf(UnrecoverableJobError);
    expect(ledger.markPurged).not.toHaveBeenCalled();
  });

  it('AC-13: an artist job never drops the featured key or calls purgeFiles', async () => {
    const { processor, purgeFiles, purgePrefixes, helpers, ledger, userRepository } = build();
    userRepository.findByIdCompact.mockResolvedValue({ id: 7, username: 'ana' });
    (processor as unknown as { usernameHistoryRepository: { findReservedByUser: Mock } })
      .usernameHistoryRepository.findReservedByUser.mockResolvedValue([]);

    const job = { name: JOB_PURGE_ARTIST_EDGE_CACHE, data: { user_id: 7 }, timestamp: Date.now() - 5_000 } as never;
    await expect(runHandler(processor, job)).resolves.toMatchObject({ purged: true, names: 1 });

    expect(helpers.deleteCached).not.toHaveBeenCalled();
    expect(purgeFiles).not.toHaveBeenCalled();
    expect(purgePrefixes).toHaveBeenCalledTimes(1);
    expect(ledger.markPurged).toHaveBeenCalledWith(7, expect.any(Number));
  });
});
