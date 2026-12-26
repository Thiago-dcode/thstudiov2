import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { UnrecoverableJobError } from '@repo/messaging/services/message-service';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { getConfigValue } from '@repo/common-lib/config/utils';
import { EDGE_PURGE_LOCALE_PREFIXES } from '@repo/common-lib/constants/edge-cache';
import { artistPath } from '@repo/common-lib/utils/artist-path';
import { isReservedUsername, USERNAME_ROUTE_PATTERN } from '@repo/common-lib/utils/username';
import {
  ARTIST_PUBLIC_PAGES_CHANGED_EVENT,
  HOMEPAGE_CHANGED_EVENT,
} from '@repo/common-lib/constants/events';
import { canonicalProductionOrigin } from 'src/common/utils/canonical-origin';
import { ArtistPublicPagesChangedEvent } from './events/artist-public-pages-changed.event';
import { HomepageChangedEvent } from './events/homepage-changed.event';
import { RequestService } from 'src/common/services/request.service';
import type { ApiLogger } from 'src/common/services/request.service';

/** Cloudflare's per-request cap on purge-by-prefix. */
export const MAX_PREFIXES_PER_REQUEST = 100;

/**
 * The only usernames ever sent: what the web's edge-cache allowlist accepts (a lowercase,
 * username-shaped, non-reserved first segment). Names are lowercased before this check.
 */
const isPurgeableUsername = (name: string): boolean =>
  name === name.toLowerCase() && USERNAME_ROUTE_PATTERN.test(name) && !isReservedUsername(name);

const PURGE_TIMEOUT_MS = 10_000;

export type EdgePurgeTarget = { host: string; zoneId: string; token: string };
export type EdgePurgeSkip = { skip: string };

type CloudflareResponse = { success?: boolean; errors?: { code?: number }[] };

export type EdgePurgeCall = { http_status: number; duration_ms: number; cf_ray: string | null };

/**
 * Edge purges of an artist's public pages (by prefix) and of the homepage (by exact URL). The
 * listeners only enqueue (debounced per artist, or globally for the homepage, see
 * `JobDispatcher.createPurgeArtistEdgeCacheJob` / `createPurgeHomepageEdgeCacheJob`);
 * `EdgeCacheProcessor` resolves what to purge and calls the helpers below. Only the canonical
 * production origin with both Cloudflare settings ever sends a request; everywhere else the job
 * completes with a skip log.
 */
@Injectable()
export class EdgeCacheService {
  private readonly logger: ApiLogger;

  constructor(private readonly requestService: RequestService) {
    this.logger = this.requestService.log('edge-cache');
  }

  /**
   * Never throws: a purge is an optimisation (the edge TTL is the fallback), so a Redis outage
   * must not fail the request that changed the page.
   */
  @OnEvent(ARTIST_PUBLIC_PAGES_CHANGED_EVENT)
  async handleArtistPublicPagesChanged(event: ArtistPublicPagesChangedEvent): Promise<void> {
    try {
      await JobDispatcher.createPurgeArtistEdgeCacheJob({
        user_id: event.userId,
        ...(event.usernames?.length ? { usernames: event.usernames } : {}),
      }, this.requestService.traceCarrier());
    } catch (error) {
      this.logger.error(
        `Could not enqueue the edge purge of user [${event.userId}] - ${error instanceof Error ? error.message : 'Unknown error'}`,
        { operation: 'enqueue' },
      );
    }
  }

  /** Never throws, for the same reason as the artist listener. */
  @OnEvent(HOMEPAGE_CHANGED_EVENT)
  async handleHomepageChanged(event: HomepageChangedEvent): Promise<void> {
    try {
      await JobDispatcher.createPurgeHomepageEdgeCacheJob(
        { portfolio_id: event.portfolioId },
        this.requestService.traceCarrier(),
      );
    } catch (error) {
      this.logger.error('Could not enqueue the homepage edge purge', {
        operation: 'homepage-purge',
        step: 'enqueue',
        portfolio_id: event.portfolioId,
        error_name: error instanceof Error ? error.name : 'UnknownError',
      });
    }
  }

  /** The gate. Fail-closed: anything but the canonical production origin with both settings skips. */
  purgeTarget(): EdgePurgeTarget | EdgePurgeSkip {
    const origin = canonicalProductionOrigin();
    if (!origin) return { skip: 'not canonical production origin' };
    const { apiToken, zoneId } = getConfigValue('cloudflare');
    if (!apiToken) return { skip: 'CLOUDFLARE_API_TOKEN missing' };
    if (!zoneId) return { skip: 'CLOUDFLARE_ZONE_ID missing' };
    return { host: new URL(origin).host, zoneId, token: apiToken };
  }

  /**
   * One prefix per name and locale (`a11studio.com[/es|/pt]/{name}`): no scheme, no query and no
   * trailing slash, so it covers the profile, every sub-page and every query-string variant.
   * It also covers `/{name}*` (`ana` purges `anabel`, and `leg` would also purge `/legal*`), which
   * only costs a cache miss. Names are lowercased and deduplicated; one that is not a valid or is
   * a reserved username is dropped (counted in `dropped`), never sent.
   */
  buildPrefixes(
    host: string,
    names: unknown[],
  ): { chunks: string[][]; names: number; dropped: number } {
    const valid = new Set<string>();
    let dropped = 0;
    for (const raw of names) {
      const name = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (isPurgeableUsername(name)) valid.add(name);
      else dropped++;
    }
    const prefixes = [...valid].flatMap((name) =>
      EDGE_PURGE_LOCALE_PREFIXES.map((locale) => `${host}${locale}${artistPath(name)}`),
    );
    const chunks: string[][] = [];
    for (let i = 0; i < prefixes.length; i += MAX_PREFIXES_PER_REQUEST) {
      chunks.push(prefixes.slice(i, i + MAX_PREFIXES_PER_REQUEST));
    }
    return { chunks, names: valid.size, dropped };
  }

  /**
   * The homepage's exact URLs, one per locale (`https://{host}/`, `/es`, `/pt`), for a purge by
   * `files`. Never a prefix: `{host}/` as a prefix would purge the whole zone. Only covers the bare
   * URLs; a query-string variant ages out with the edge TTL.
   */
  buildHomepageUrls(host: string): string[] {
    return EDGE_PURGE_LOCALE_PREFIXES.map((locale) => `https://${host}${locale || '/'}`);
  }

  /** One purge-by-prefix request; see `callPurge` for the error semantics. */
  async purgePrefixes(target: EdgePurgeTarget, prefixes: string[]): Promise<EdgePurgeCall> {
    return this.callPurge(target, { prefixes });
  }

  /** One purge-by-URL request (exact cache keys); see `callPurge` for the error semantics. */
  async purgeFiles(target: EdgePurgeTarget, files: string[]): Promise<EdgePurgeCall> {
    return this.callPurge(target, { files });
  }

  /**
   * One purge request. Throws a plain `Error` on what may pass (429, 5xx, network error, timeout) so
   * the queue retries with backoff, and `UnrecoverableJobError` on what will not (any other 4xx, or a 2xx
   * without `success: true`), so a bad token or zone does not burn the shared rate budget. Errors
   * and logs carry the status and Cloudflare's error codes only: never the token or headers.
   */
  private async callPurge(
    target: EdgePurgeTarget,
    payload: { prefixes: string[] } | { files: string[] },
  ): Promise<EdgePurgeCall> {
    const startedAt = Date.now();
    let res: Response;
    try {
      res = await fetch(
        `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(target.zoneId)}/purge_cache`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${target.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(PURGE_TIMEOUT_MS),
        },
      );
    } catch (error) {
      // The cause is dropped on purpose: only its kind is reported, so nothing from the request
      // (headers included) can end up in a log through the error.
      const reason =
        error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')
          ? 'timed out'
          : 'network error';
      // eslint-disable-next-line preserve-caught-error -- the cause is dropped on purpose (see above)
      throw new Error(`Cloudflare purge ${reason}, will retry`);
    }

    const body = (await res.json().catch(() => null)) as CloudflareResponse | null;
    const codes = (Array.isArray(body?.errors) ? body.errors : [])
      .map((error) => error?.code)
      .filter((code): code is number => typeof code === 'number');
    const detail = `HTTP ${res.status}${codes.length ? `, Cloudflare errors ${codes.join(',')}` : ''}`;

    if (res.status === 429 || res.status >= 500) {
      throw new Error(`Cloudflare purge failed, will retry (${detail})`);
    }
    if (!res.ok || body?.success !== true) {
      // No line here: the consumer logs an UnrecoverableJobError as a permanent failure.
      throw new UnrecoverableJobError(`Cloudflare purge rejected, not retried (${detail})`);
    }
    // The ray id lets Cloudflare support find the exact request.
    return { http_status: res.status, duration_ms: Date.now() - startedAt, cf_ray: res.headers?.get?.('cf-ray') ?? null };
  }
}
