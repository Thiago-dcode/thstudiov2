import type { MockInstance } from 'vitest';
import { UnrecoverableJobError } from '@repo/messaging/services/message-service';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { EdgeCacheService, EdgePurgeTarget, MAX_PREFIXES_PER_REQUEST } from '../edge-cache.service';
import { ArtistPublicPagesChangedEvent } from '../events/artist-public-pages-changed.event';
import { HomepageChangedEvent } from '../events/homepage-changed.event';
import { RESERVED_USERNAMES } from '@repo/common-lib/constants/reserved-usernames';

/** Never a real token: the specs assert it never leaks into a message or a log line. */
const TOKEN = 'cf-test-token-should-never-be-logged';
const ZONE = 'zone-123';

const ENV_KEYS = ['NODE_ENV', 'APP_URL', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ZONE_ID'] as const;

const setEnv = (env: Partial<Record<(typeof ENV_KEYS)[number], string>>) => {
  for (const key of ENV_KEYS) {
    // Empty rather than deleted: `config()` re-reads the repo `.env`, and dotenv never overrides
    // a key that is already present.
    process.env[key] = env[key] ?? '';
  }
};

const productionEnv = {
  NODE_ENV: 'production',
  APP_URL: 'https://a11studio.com',
  CLOUDFLARE_API_TOKEN: TOKEN,
  CLOUDFLARE_ZONE_ID: ZONE,
};

const buildLogger = () => {
  const logger = {
    name: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  logger.name.mockReturnValue(logger);
  return logger;
};

const jsonResponse = (status: number, body: unknown) =>
  ({
    status,
    ok: status >= 200 && status < 300,
    json: vi.fn().mockResolvedValue(body),
  }) as unknown as Response;

/** Every string a logger mock or an error received, to prove the token is in none of them. */
const everythingLogged = (logger: ReturnType<typeof buildLogger>) =>
  JSON.stringify([logger.info.mock.calls, logger.warn.mock.calls, logger.error.mock.calls]);

describe('EdgeCacheService', () => {
  const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  let logger: ReturnType<typeof buildLogger>;
  let service: EdgeCacheService;
  let fetchMock: MockInstance;

  beforeEach(() => {
    logger = buildLogger();
    service = new EdgeCacheService(consoleRequestService(logger as never));
    // Never the real Cloudflare API.
    fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('fetch must be stubbed per test');
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
    }
  });

  describe('purgeTarget (the gate)', () => {
    it('returns the canonical host, zone and token on production with both settings', () => {
      setEnv(productionEnv);

      expect(service.purgeTarget()).toEqual({ host: 'a11studio.com', zoneId: ZONE, token: TOKEN });
    });

    it('skips when NODE_ENV is not production', () => {
      setEnv({ ...productionEnv, NODE_ENV: 'development' });

      expect(service.purgeTarget()).toEqual({ skip: 'not canonical production origin' });
    });

    it('skips the dev host even in production mode', () => {
      setEnv({ ...productionEnv, APP_URL: 'https://dev.a11studio.com' });

      expect(service.purgeTarget()).toEqual({ skip: 'not canonical production origin' });
    });

    it('skips when APP_URL is missing or malformed', () => {
      setEnv({ ...productionEnv, APP_URL: 'not a url' });
      expect(service.purgeTarget()).toEqual({ skip: 'not canonical production origin' });

      setEnv({ ...productionEnv, APP_URL: '' });
      expect(service.purgeTarget()).toEqual({ skip: 'not canonical production origin' });
    });

    it('skips when the token is missing', () => {
      setEnv({ ...productionEnv, CLOUDFLARE_API_TOKEN: '' });

      expect(service.purgeTarget()).toEqual({ skip: 'CLOUDFLARE_API_TOKEN missing' });
    });

    it('skips when the zone is missing', () => {
      setEnv({ ...productionEnv, CLOUDFLARE_ZONE_ID: '' });

      expect(service.purgeTarget()).toEqual({ skip: 'CLOUDFLARE_ZONE_ID missing' });
    });
  });

  describe('buildPrefixes: root artist URLs and reserved names (AC-23)', () => {
    it('AC-23: user ana purges the three root prefixes and no /artists/ prefix', () => {
      const { chunks } = service.buildPrefixes('a11studio.com', ['ana']);

      expect(chunks.flat()).toEqual(['a11studio.com/ana', 'a11studio.com/es/ana', 'a11studio.com/pt/ana']);
      expect(chunks.flat().some((p) => p.includes('/artists'))).toBe(false);
    });

    it('AC-23: a reserved name (any casing) is dropped, counted in dropped and never sent', () => {
      const { chunks, names, dropped } = service.buildPrefixes('a11studio.com', [
        'atelier', 'Atelier', 'youtube', 'for', 'ana',
      ]);

      expect(chunks.flat()).toEqual(['a11studio.com/ana', 'a11studio.com/es/ana', 'a11studio.com/pt/ana']);
      expect(names).toBe(1);
      expect(dropped).toBe(4);
    });

    it('AC-23: an invalid name (too short, dotted, path-like) is dropped as well', () => {
      const { chunks, dropped } = service.buildPrefixes('a11studio.com', ['ab', 'a.b', 'ana/x', '', 42, null]);

      expect(chunks).toEqual([]);
      expect(dropped).toBe(6);
    });

    it('AC-23: every reserved name in the map is dropped', () => {
      const reserved = Object.keys(RESERVED_USERNAMES);
      const { chunks, names, dropped } = service.buildPrefixes('a11studio.com', reserved);

      expect(chunks).toEqual([]);
      expect(names).toBe(0);
      expect(dropped).toBe(reserved.length);
    });
  });

  describe('buildPrefixes', () => {
    it('purges every locale with no scheme, no query and no trailing slash', () => {
      const { chunks, names, dropped } = service.buildPrefixes('a11studio.com', ['ana']);

      expect(chunks).toEqual([
        ['a11studio.com/ana', 'a11studio.com/es/ana', 'a11studio.com/pt/ana'],
      ]);
      expect(names).toBe(1);
      expect(dropped).toBe(0);
      for (const prefix of chunks.flat()) {
        expect(prefix).not.toMatch(/^https?:|\/$|\?|\/en\//);
      }
    });

    it('lowercases and deduplicates names', () => {
      const { chunks, names } = service.buildPrefixes('a11studio.com', ['Ana', 'ana', ' ANA ', 'bob_1-x']);

      expect(names).toBe(2);
      expect(chunks.flat()).toEqual([
        'a11studio.com/ana',
        'a11studio.com/es/ana',
        'a11studio.com/pt/ana',
        'a11studio.com/bob_1-x',
        'a11studio.com/es/bob_1-x',
        'a11studio.com/pt/bob_1-x',
      ]);
    });

    it('drops anything that is not a username, and never sends it', () => {
      const { chunks, names, dropped } = service.buildPrefixes('a11studio.com', [
        'ana',
        '../admin',
        'a/b',
        'ana?x=1',
        '',
        'naïve',
        null,
        42,
      ]);

      expect(names).toBe(1);
      expect(dropped).toBe(7);
      expect(chunks.flat()).toHaveLength(3);
    });

    it(`chunks at ${MAX_PREFIXES_PER_REQUEST} prefixes per request`, () => {
      const many = Array.from({ length: 40 }, (_, i) => `artist${i}`);

      const { chunks } = service.buildPrefixes('a11studio.com', many);

      expect(chunks.map((chunk) => chunk.length)).toEqual([100, 20]);
    });

    it('returns no chunk for no valid name', () => {
      expect(service.buildPrefixes('a11studio.com', ['%%']).chunks).toEqual([]);
    });
  });

  describe('purgePrefixes', () => {
    const target: EdgePurgeTarget = { host: 'a11studio.com', zoneId: ZONE, token: TOKEN };
    const prefixes = ['a11studio.com/ana'];

    it('POSTs the prefixes to the zone purge endpoint with the bearer token', async () => {
      fetchMock.mockResolvedValue(jsonResponse(200, { success: true, errors: [] }));

      await expect(service.purgePrefixes(target, prefixes)).resolves.toEqual({
        http_status: 200,
        duration_ms: expect.any(Number),
        cf_ray: null,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [
        string,
        { method: string; headers: Record<string, string>; body: string; signal: AbortSignal },
      ];
      expect(url).toBe(`https://api.cloudflare.com/client/v4/zones/${ZONE}/purge_cache`);
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
      expect(JSON.parse(init.body)).toEqual({ prefixes });
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it.each([429, 500, 502, 503])('throws a retryable error on HTTP %i', async (status: number) => {
      fetchMock.mockResolvedValue(jsonResponse(status, { success: false, errors: [{ code: 10000 }] }));

      const error = await service.purgePrefixes(target, prefixes).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(UnrecoverableJobError);
      expect((error as Error).message).toContain(`HTTP ${status}`);
    });

    it('throws a retryable error on a timeout', async () => {
      fetchMock.mockRejectedValue(Object.assign(new Error('aborted'), { name: 'TimeoutError' }));

      const error = await service.purgePrefixes(target, prefixes).catch((e: unknown) => e);

      expect(error).not.toBeInstanceOf(UnrecoverableJobError);
      expect((error as Error).message).toContain('timed out');
    });

    it('throws a retryable error on a network failure, without its cause', async () => {
      fetchMock.mockRejectedValue(new TypeError(`fetch failed Bearer ${TOKEN}`));

      const error = await service.purgePrefixes(target, prefixes).catch((e: unknown) => e);

      expect(error).not.toBeInstanceOf(UnrecoverableJobError);
      expect((error as Error).message).toContain('network error');
      expect((error as Error).message).not.toContain(TOKEN);
    });

    it.each([400, 401, 403])(
      'throws UnrecoverableJobError on HTTP %i and logs the status and error codes',
      async (status: number) => {
        fetchMock.mockResolvedValue(
          jsonResponse(status, { success: false, errors: [{ code: 10000 }, { code: 1012 }] }),
        );

        const error = await service.purgePrefixes(target, prefixes).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(UnrecoverableJobError);
        expect((error as Error).message).toContain(`HTTP ${status}`);
        expect((error as Error).message).toContain('10000,1012');
        // The service no longer logs this: the failed-job line owns UnrecoverableJobError.
        expect(logger.error).not.toHaveBeenCalled();
      },
    );

    it('throws UnrecoverableJobError on a 200 without success: true', async () => {
      fetchMock.mockResolvedValue(jsonResponse(200, { success: false, errors: [{ code: 1134 }] }));

      const error = await service.purgePrefixes(target, prefixes).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(UnrecoverableJobError);
      expect((error as Error).message).toContain('1134');
    });

    it('throws UnrecoverableJobError on a 200 whose body is not JSON', async () => {
      fetchMock.mockResolvedValue({
        status: 200,
        ok: true,
        json: vi.fn().mockRejectedValue(new SyntaxError('bad json')),
      } as unknown as Response);

      await expect(service.purgePrefixes(target, prefixes)).rejects.toBeInstanceOf(UnrecoverableJobError);
    });

    it('never puts the token in an error or a log line', async () => {
      const outcomes = [
        jsonResponse(200, { success: true }),
        jsonResponse(429, {}),
        jsonResponse(500, {}),
        jsonResponse(401, { success: false, errors: [{ code: 10000 }] }),
        jsonResponse(200, { success: false }),
      ];
      const messages: string[] = [];
      for (const outcome of outcomes) {
        fetchMock.mockResolvedValueOnce(outcome);
        await service.purgePrefixes(target, prefixes).catch((e: Error) => messages.push(e.message));
      }

      expect(messages).toHaveLength(4);
      expect(messages.join('\n')).not.toContain(TOKEN);
      expect(everythingLogged(logger)).not.toContain(TOKEN);
    });
  });

  describe('buildHomepageUrls (AC-9)', () => {
    it('AC-9: returns exactly the three exact URLs, in order', () => {
      expect(service.buildHomepageUrls('a11studio.com')).toEqual([
        'https://a11studio.com/',
        'https://a11studio.com/es',
        'https://a11studio.com/pt',
      ]);
    });

    it('AC-9: every entry has a scheme and a path, none is a prefix or wildcard, and /en is never sent', () => {
      const urls = service.buildHomepageUrls('a11studio.com');
      expect(urls).toHaveLength(3);
      for (const url of urls) {
        expect(url.startsWith('https://a11studio.com/')).toBe(true);
        expect(url.endsWith('/*')).toBe(false);
        expect(new URL(url).host).toBe('a11studio.com');
      }
      expect(urls.some((u) => u.includes('/en'))).toBe(false);
    });
  });

  describe('purgeFiles (AC-10)', () => {
    const target: EdgePurgeTarget = { host: 'a11studio.com', zoneId: ZONE, token: TOKEN };
    const files = ['https://a11studio.com/', 'https://a11studio.com/es', 'https://a11studio.com/pt'];

    it('AC-10: POSTs {files} (no prefixes key) to the zone endpoint with the bearer token', async () => {
      fetchMock.mockResolvedValue(jsonResponse(200, { success: true, errors: [] }));

      await expect(service.purgeFiles(target, files)).resolves.toEqual({
        http_status: 200,
        duration_ms: expect.any(Number),
        cf_ray: null,
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, { method: string; headers: Record<string, string>; body: string }];
      expect(url).toBe(`https://api.cloudflare.com/client/v4/zones/${ZONE}/purge_cache`);
      expect(init.method).toBe('POST');
      expect(init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
      expect(JSON.parse(init.body)).toEqual({ files });
      expect('prefixes' in JSON.parse(init.body)).toBe(false);
    });

    it('AC-10: purgePrefixes keeps its body shape {prefixes} with no files key', async () => {
      fetchMock.mockResolvedValue(jsonResponse(200, { success: true }));
      await service.purgePrefixes(target, ['a11studio.com/ana']);
      const body = JSON.parse((fetchMock.mock.calls[0][1] as { body: string }).body);
      expect(body).toEqual({ prefixes: ['a11studio.com/ana'] });
    });

    it.each([429, 500, 502, 503])('AC-10: HTTP %i throws a retryable plain Error', async (status: number) => {
      fetchMock.mockResolvedValue(jsonResponse(status, { success: false, errors: [{ code: 10000 }] }));
      const error = await service.purgeFiles(target, files).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(UnrecoverableJobError);
      expect((error as Error).message).toContain(`HTTP ${status}`);
    });

    it('AC-10: a timeout and a network error are retryable, the cause is dropped', async () => {
      fetchMock.mockRejectedValueOnce(Object.assign(new Error('aborted'), { name: 'TimeoutError' }));
      const timeout = await service.purgeFiles(target, files).catch((e: unknown) => e);
      expect(timeout).not.toBeInstanceOf(UnrecoverableJobError);
      expect((timeout as Error).message).toContain('timed out');

      fetchMock.mockRejectedValueOnce(new TypeError(`fetch failed Bearer ${TOKEN}`));
      const network = await service.purgeFiles(target, files).catch((e: unknown) => e);
      expect(network).not.toBeInstanceOf(UnrecoverableJobError);
      expect((network as Error).message).not.toContain(TOKEN);
    });

    it.each([400, 401, 403])('AC-10: HTTP %i throws UnrecoverableJobError', async (status: number) => {
      fetchMock.mockResolvedValue(jsonResponse(status, { success: false, errors: [{ code: 1012 }] }));
      const error = await service.purgeFiles(target, files).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnrecoverableJobError);
      expect((error as Error).message).toContain('1012');
    });

    it('AC-10: a 200 without success: true throws UnrecoverableJobError', async () => {
      fetchMock.mockResolvedValue(jsonResponse(200, { success: false }));
      await expect(service.purgeFiles(target, files)).rejects.toBeInstanceOf(UnrecoverableJobError);
    });

    it('AC-10: the token never appears in an error or a log line', async () => {
      const outcomes = [jsonResponse(429, {}), jsonResponse(500, {}), jsonResponse(401, {}), jsonResponse(200, { success: false })];
      const messages: string[] = [];
      for (const outcome of outcomes) {
        fetchMock.mockResolvedValueOnce(outcome);
        await service.purgeFiles(target, files).catch((e: Error) => messages.push(e.message));
      }
      expect(messages).toHaveLength(4);
      expect(messages.join('\n')).not.toContain(TOKEN);
      expect(everythingLogged(logger)).not.toContain(TOKEN);
    });
  });

  describe('handleHomepageChanged (the listener, AC-7)', () => {
    it('AC-7: enqueues the homepage purge with the portfolio id and the trace carrier', async () => {
      const enqueue = vi.spyOn(JobDispatcher, 'createPurgeHomepageEdgeCacheJob').mockResolvedValue(undefined);

      await service.handleHomepageChanged(new HomepageChangedEvent(5));

      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue).toHaveBeenCalledWith({ portfolio_id: 5 }, expect.objectContaining({ service: 'api' }));
    });

    it('AC-7: swallows an enqueue failure and logs one error line with step and error_name, no raw message', async () => {
      vi
        .spyOn(JobDispatcher, 'createPurgeHomepageEdgeCacheJob')
        .mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:6379'), { name: 'ConnError' }));

      await expect(service.handleHomepageChanged(new HomepageChangedEvent(5))).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error).toHaveBeenCalledWith(
        'Could not enqueue the homepage edge purge',
        expect.objectContaining({
          operation: 'homepage-purge',
          step: 'enqueue',
          portfolio_id: 5,
          error_name: 'ConnError',
        }),
      );
      expect(JSON.stringify(logger.error.mock.calls)).not.toContain('10.0.0.1');
    });
  });

  describe('handleArtistPublicPagesChanged (the listener)', () => {
    it('enqueues a debounced purge job for the user', async () => {
      const enqueue = vi
        .spyOn(JobDispatcher, 'createPurgeArtistEdgeCacheJob')
        .mockResolvedValue(undefined);

      await service.handleArtistPublicPagesChanged(new ArtistPublicPagesChangedEvent(7));

      expect(enqueue).toHaveBeenCalledWith({ user_id: 7 }, expect.objectContaining({ service: 'api' }));
    });

    it('passes the payload names through', async () => {
      const enqueue = vi
        .spyOn(JobDispatcher, 'createPurgeArtistEdgeCacheJob')
        .mockResolvedValue(undefined);

      await service.handleArtistPublicPagesChanged(
        new ArtistPublicPagesChangedEvent(7, ['old', 'new']),
      );

      expect(enqueue).toHaveBeenCalledWith({ user_id: 7, usernames: ['old', 'new'] }, expect.objectContaining({ service: 'api' }));
    });

    it('swallows and logs an enqueue failure, so the request that changed the page still succeeds', async () => {
      vi
        .spyOn(JobDispatcher, 'createPurgeArtistEdgeCacheJob')
        .mockRejectedValue(new Error('connect ECONNREFUSED 127.0.0.1:6379'));

      await expect(
        service.handleArtistPublicPagesChanged(new ArtistPublicPagesChangedEvent(7)),
      ).resolves.toBeUndefined();

      expect(logger.error).toHaveBeenCalledWith(expect.stringContaining('user [7]'), { operation: 'enqueue' });
    });
  });
});
