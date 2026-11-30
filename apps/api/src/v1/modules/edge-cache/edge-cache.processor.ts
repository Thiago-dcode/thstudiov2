import { InjectQueue, Processor } from '@nestjs/bullmq';
import { HttpException, HttpStatus } from '@nestjs/common';
import { Job, Queue, Worker } from 'bullmq';
import { CACHE_KEY_FEATURED_PORTFOLIO } from '@repo/common-lib/constants/cache';
import { EDGE_HTML_MAX_STALE_MS } from '@repo/common-lib/constants/edge-cache';
import {
  EDGE_CACHE_QUEUE,
  JOB_PURGE_ARTIST_EDGE_CACHE,
  JOB_PURGE_HOMEPAGE_EDGE_CACHE,
} from '@repo/common-lib/constants/queues';
import type {
  PurgeArtistEdgeCacheJobInput,
  PurgeHomepageEdgeCacheJobInput,
} from '@repo/common-lib/types/edge-cache';
import { GlobalProcessor } from 'src/common/processors/global.processor';
import { Helpers } from 'src/common/services/helpers.service';
import { UsernameHistoryRepository } from '../username-history/username-history.repository';
import { UserRepository } from '../users/users.repository';
import { EdgeCacheService } from './edge-cache.service';
import { EdgePurgeLedger } from './edge-purge-ledger';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';

export type PurgeArtistEdgeCacheResult =
  | { purged: false; reason: string }
  | { purged: true; names: number; prefixes: number; requests: number };

export type PurgeHomepageEdgeCacheResult =
  | { purged: false; reason: string }
  | { purged: true; files: number; requests: number };

/**
 * One job at a time per replica. Deliberately no BullMQ `limiter`: it would count every job,
 * including the skips that never reach Cloudflare. The rate is enforced on real calls only, by
 * `EdgePurgeLedger.takeSlots` (4 per sliding minute across every replica, which leaves room in the
 * account's purge budget for the deploy's hostname purge).
 */
export const EDGE_CACHE_PROCESSOR_OPTIONS = {
  concurrency: 1,
};

/**
 * Margin for clock skew between the process that enqueued a job (`job.timestamp`) and the one that
 * stamped the last purge. A job this close to that purge is purged again rather than risk a miss.
 */
export const EDGE_PURGE_COVER_SKEW_MS = 1_000;

@Processor(EDGE_CACHE_QUEUE, EDGE_CACHE_PROCESSOR_OPTIONS)
export class EdgeCacheProcessor extends GlobalProcessor {
  private readonly logger: ApiLogger;

  constructor(
    private readonly edgeCacheService: EdgeCacheService,
    private readonly userRepository: UserRepository,
    private readonly usernameHistoryRepository: UsernameHistoryRepository,
    private readonly requestService: RequestService,
    private readonly ledger: EdgePurgeLedger,
    @InjectQueue(EDGE_CACHE_QUEUE) private readonly queue: Queue,
    private readonly helpers: Helpers,
  ) {
    super();
    this.logger = this.requestService.log('edge-cache');
  }

  async process(
    job: Job<PurgeArtistEdgeCacheJobInput> | Job<PurgeHomepageEdgeCacheJobInput>,
  ): Promise<unknown> {
    switch (job.name) {
      case JOB_PURGE_ARTIST_EDGE_CACHE:
        return await this.purgeArtist(job as Job<PurgeArtistEdgeCacheJobInput>);
      case JOB_PURGE_HOMEPAGE_EDGE_CACHE:
        return await this.purgeHomepage(job as Job<PurgeHomepageEdgeCacheJobInput>);
      default:
        throw new Error(`Job name "${job.name}" not recognized`);
    }
  }

  private async purgeArtist(
    job: Job<PurgeArtistEdgeCacheJobInput>,
  ): Promise<PurgeArtistEdgeCacheResult> {
    const userId = job.data.user_id;
    // Per-call operation: never the name builder on this shared logger. The user id is on every line.
    const op = { operation: 'purge' };
    const log = {
      info: (message: string, extra?: Record<string, unknown>) => this.logger.info(message, { user_id: userId, ...extra, ...op }),
      warn: (message: string, extra?: Record<string, unknown>) => this.logger.warn(message, { user_id: userId, ...extra, ...op }),
    };

    const target = this.edgeCacheService.purgeTarget();
    if ('skip' in target) {
      log.info('Edge purge skipped', { reason: target.skip });
      return { purged: false, reason: target.skip };
    }

    // Queued past the edge TTL (held back by the rate limit): those pages have refreshed already,
    // so the request would only spend rate budget.
    if (Date.now() - job.timestamp > EDGE_HTML_MAX_STALE_MS) {
      log.info('Edge purge skipped', { reason: 'stale' });
      return { purged: false, reason: 'stale' };
    }

    // A purge of this artist started after this trigger: it read the change this job is for, so
    // this one is already done. This is what collapses a backlog for one artist (a bulk upload whose
    // items finish seconds apart) into a single call, and it costs no rate budget.
    const lastPurgedAt = await this.ledger.lastPurgedAt(userId);
    if (lastPurgedAt !== null && lastPurgedAt >= job.timestamp + EDGE_PURGE_COVER_SKEW_MS) {
      log.info('Edge purge skipped', { reason: 'covered' });
      return { purged: false, reason: 'covered' };
    }

    // Before the names are read: everything written before this instant is in what gets purged.
    const startedAt = Date.now();
    const names = await this.resolveUsernames(job.data);
    const {
      chunks,
      names: nameCount,
      dropped,
    } = this.edgeCacheService.buildPrefixes(target.host, names);
    if (dropped) {
      log.warn('Edge purge dropped invalid usernames', { dropped });
    }
    if (!chunks.length) {
      log.info('Edge purge skipped', { reason: 'no usernames' });
      return { purged: false, reason: 'no usernames' };
    }

    const slot = await this.ledger.takeSlots(chunks.length);
    if ('retryInMs' in slot) {
      // Back to the FRONT of the queue, without spending an attempt, and this worker pauses until
      // a slot frees up. It runs again then, and may by then be covered by another purge.
      log.info('Edge purge deferred for a slot', { retry_in_s: Math.ceil(slot.retryInMs / 1000) });
      await this.queue.rateLimit(slot.retryInMs);
      throw Worker.RateLimitError();
    }

    let cfRay: string | null = null;
    for (const prefixes of chunks) {
      const call = await this.edgeCacheService.purgePrefixes(target, prefixes);
      cfRay = call?.cf_ray ?? cfRay;
    }
    await this.ledger.markPurged(userId, startedAt);
    const prefixCount = chunks.reduce((total, chunk) => total + chunk.length, 0);
    log.info('Edge purge completed', {
      names: nameCount,
      prefixes: prefixCount,
      requests: chunks.length,
      duration_ms: Date.now() - startedAt,
      cf_ray: cfRay,
    });
    return { purged: true, names: nameCount, prefixes: prefixCount, requests: chunks.length };
  }

  /**
   * The homepage's 3 exact URLs (`buildHomepageUrls`), never a prefix and never `purgePrefixes`.
   * Same stale / covered / slot steps as `purgeArtist`, under the ledger scope `homepage`.
   */
  private async purgeHomepage(
    job: Job<PurgeHomepageEdgeCacheJobInput>,
  ): Promise<PurgeHomepageEdgeCacheResult> {
    // Per-call operation, as in `purgeArtist`. The portfolio id is on every line.
    const extras = { portfolio_id: job.data?.portfolio_id, operation: 'homepage-purge' };
    const log = {
      info: (message: string, extra?: Record<string, unknown>) => this.logger.info(message, { ...extra, ...extras }),
      error: (message: string, extra?: Record<string, unknown>) => this.logger.error(message, { ...extra, ...extras }),
      success: (message: string, extra?: Record<string, unknown>) => this.logger.success(message, { ...extra, ...extras }),
    };

    // The delayed second drop, before the gate so it runs everywhere: a `findFeatured` miss that read
    // the DB before the write can have re-filled the key after the request dropped it. Done before
    // the Cloudflare call, so the render the purge triggers reads fresh data.
    try {
      await this.helpers.deleteCached(CACHE_KEY_FEATURED_PORTFOLIO);
    } catch (error) {
      log.error('Featured portfolio cache drop failed', {
        step: 'redis-delete',
        error_name: error instanceof Error ? error.name : 'UnknownError',
      });
    }

    const target = this.edgeCacheService.purgeTarget();
    if ('skip' in target) {
      log.info('Homepage edge purge skipped', { reason: target.skip });
      return { purged: false, reason: target.skip };
    }

    if (Date.now() - job.timestamp > EDGE_HTML_MAX_STALE_MS) {
      log.info('Homepage edge purge skipped', { reason: 'stale' });
      return { purged: false, reason: 'stale' };
    }

    const lastPurgedAt = await this.ledger.lastPurgedAt('homepage');
    if (lastPurgedAt !== null && lastPurgedAt >= job.timestamp + EDGE_PURGE_COVER_SKEW_MS) {
      log.info('Homepage edge purge skipped', { reason: 'covered' });
      return { purged: false, reason: 'covered' };
    }

    // After the Redis drop: everything written before this instant is in what gets purged.
    const startedAt = Date.now();
    const slot = await this.ledger.takeSlots(1);
    if ('retryInMs' in slot) {
      log.info('Homepage edge purge deferred for a slot', { retry_in_s: Math.ceil(slot.retryInMs / 1000) });
      await this.queue.rateLimit(slot.retryInMs);
      throw Worker.RateLimitError();
    }

    const files = this.edgeCacheService.buildHomepageUrls(target.host);
    // Throws on failure (retryable or not); the ledger is then not stamped, so a retry is not covered.
    const call = await this.edgeCacheService.purgeFiles(target, files);
    await this.ledger.markPurged('homepage', startedAt);
    log.success('Homepage edge purge completed', {
      files: files.length,
      requests: 1,
      duration_ms: Date.now() - startedAt,
      cf_ray: call?.cf_ray ?? null,
    });
    return { purged: true, files: files.length, requests: 1 };
  }

  /**
   * Resolved now rather than at enqueue time, so a debounced `replace` can never lose a name: the
   * payload's (a hard-deleted account has no row left), the current one, and every previous one
   * still reserved (each 308s to the current one). Two indexed lookups.
   */
  private async resolveUsernames(data: PurgeArtistEdgeCacheJobInput): Promise<string[]> {
    const [current, reserved] = await Promise.all([
      this.currentUsername(data.user_id),
      this.usernameHistoryRepository.findReservedByUser(data.user_id),
    ]);
    return [...(data.usernames ?? []), ...(current ? [current] : []), ...reserved];
  }

  /** Whatever the account's visibility: a hidden artist's cached pages must go too. */
  private async currentUsername(userId: number): Promise<string | null> {
    try {
      return (await this.userRepository.findByIdCompact(userId))?.username ?? null;
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() === HttpStatus.NOT_FOUND) return null;
      throw error;
    }
  }
}
