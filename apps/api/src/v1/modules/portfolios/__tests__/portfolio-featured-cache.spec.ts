import type { Mock } from 'vitest';
vi.mock('src/common/utils/user-lock', () => ({
  ENTITY_CREATE_LOCK_TTL_MS: 1000,
  withUserLock: (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn(),
}));
vi.mock('src/common/utils/owned-ids.util', () => ({
  assertOwnedIds: vi.fn().mockResolvedValue(undefined),
  classifyOwnedIds: vi.fn(),
}));
vi.mock('@repo/payments/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));
vi.mock('@repo/common-lib/utils/uuid', () => ({
  generateUUID: vi.fn(async () => 'uuid'),
}));

import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { CACHE_KEY_FEATURED_PORTFOLIO } from '@repo/common-lib/constants/cache';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT, HOMEPAGE_CHANGED_EVENT } from '@repo/common-lib/constants/events';
import { HomepageChangedEvent } from '../../edge-cache/events/homepage-changed.event';
import { PortfolioService } from '../portfolio.service';

const OWNER = 7;
const ID = 5;
const FEATURED_KEY = 'portfolio-featured';
const OPERATION = 'featured-portfolio-invalidate';

type Line = { level: string; message: string; channel: string; operation?: string; extra: Record<string, unknown> };

const row = (isFeatured: boolean) => ({
  id: ID,
  user_id: OWNER,
  slug: 'my-work',
  thumbnail: null,
  is_highlight: false,
  is_active: true,
  is_featured: isFeatured,
});

const build = (opts: { featured: boolean; deleteRejects?: boolean; statusWrite?: unknown }) => {
  const lines: Line[] = [];
  const loggerFor = (channel: string, options?: { operation?: string }) =>
    new Proxy(
      {},
      {
        get: (_t, level: string) => (message: string, extra: Record<string, unknown> = {}) => {
          lines.push({ level, message, channel, operation: options?.operation, extra });
        },
      },
    );
  const requestService = {
    user: { id: OWNER, public_id: 'pub' },
    log: (channel: string, options?: { operation?: string }) => loggerFor(channel, options),
    traceCarrier: () => ({ service: 'api' }),
  };

  const order: string[] = [];
  const repository = {
    getOneCompact: vi.fn().mockResolvedValue(row(opts.featured)),
    updateById: vi.fn(async () => {
      order.push('write');
      return { id: ID };
    }),
    updateStatus: vi.fn(async () => {
      order.push('write');
      return opts.statusWrite === undefined ? { id: ID, is_highlight: false, is_active: false } : opts.statusWrite;
    }),
    delete: vi.fn(async () => {
      order.push('write');
    }),
    exists: vi.fn().mockResolvedValue(true),
    countHighlights: vi.fn().mockResolvedValue(0),
  };
  const helpers = {
    deleteCached: vi.fn(async (key: string) => {
      if (key === FEATURED_KEY) {
        order.push('drop');
        if (opts.deleteRejects) throw Object.assign(new Error('redis down: secret-detail'), { name: 'ReplyError' });
      }
    }),
    deleteAsset: vi.fn().mockResolvedValue(undefined),
  };
  const emitter = {
    emit: vi.fn((name: string) => {
      order.push(`emit:${name}`);
    }),
  };
  const layoutService = {
    resolveLayoutConfig: vi.fn().mockResolvedValue({ layout: 'L', config: {} }),
    persistConfig: vi.fn(async () => {
      order.push('layout');
    }),
  };
  const service = new PortfolioService(
    repository as never,
    requestService as never,
    {} as never,
    emitter as never,
    helpers as never,
    {} as never,
    layoutService as never,
    {} as never,
    { recordFirstPortfolioPublished: vi.fn().mockResolvedValue(false) } as never,
    { assertCategoriesAllowedForUser: vi.fn().mockResolvedValue([]) } as never,
  );
  return { service, repository, helpers, emitter, lines, order, layoutService };
};

const updateBody = { title: undefined, media: [{ id: 1, position: 1 }], layout: { layout_id: 1, config: {} } } as never;

const homepageEmits = (emitter: { emit: Mock }) =>
  emitter.emit.mock.calls.filter(([name]) => name === HOMEPAGE_CHANGED_EVENT);
const featuredDrops = (helpers: { deleteCached: Mock }) =>
  helpers.deleteCached.mock.calls.filter(([key]) => key === FEATURED_KEY);
const featuredLines = (lines: Line[]) => lines.filter((l) => l.operation === OPERATION);

describe('PortfolioService featured-portfolio cache invalidation', () => {
  beforeEach(() => {
    vi.spyOn(JobDispatcher, 'createComputeUserMetricsJob').mockResolvedValue(undefined as never);
  });
  afterEach(() => vi.restoreAllMocks());

  it('the shared key constant is the exact live key, with no language suffix', () => {
    expect(CACHE_KEY_FEATURED_PORTFOLIO).toBe(FEATURED_KEY);
  });

  describe('update()', () => {
    it('AC-1: a featured portfolio drops the exact key after the write and layout, then emits the homepage event once', async () => {
      const { service, helpers, emitter, order } = build({ featured: true });

      await service.update(ID, updateBody);

      const drops = featuredDrops(helpers);
      expect(drops).toHaveLength(1);
      // The exact key with no options: never `appended_language`.
      expect(drops[0]).toEqual([FEATURED_KEY]);

      const emits = homepageEmits(emitter);
      expect(emits).toHaveLength(1);
      expect(emits[0][1]).toBeInstanceOf(HomepageChangedEvent);
      expect(emits[0][1]).toEqual(expect.objectContaining({ portfolioId: ID }));

      expect(order.indexOf('write')).toBeLessThan(order.indexOf('layout'));
      expect(order.indexOf('layout')).toBeLessThan(order.indexOf('drop'));
      expect(order.indexOf('drop')).toBeLessThan(order.indexOf(`emit:${HOMEPAGE_CHANGED_EVENT}`));

      const artistEmits = emitter.emit.mock.calls.filter(([n]) => n === ARTIST_PUBLIC_PAGES_CHANGED_EVENT);
      expect(artistEmits).toHaveLength(1);
    });

    it('AC-2: a non-featured portfolio never drops the key or emits the homepage event; the existing side effects stay', async () => {
      const { service, helpers, emitter, lines } = build({ featured: false });

      await service.update(ID, updateBody);

      expect(featuredDrops(helpers)).toHaveLength(0);
      expect(homepageEmits(emitter)).toHaveLength(0);
      // Existing: highlight count + SEO drops, and the artist purge.
      expect(helpers.deleteCached).toHaveBeenCalledWith(expect.stringContaining('highlight'));
      expect(helpers.deleteCached).toHaveBeenCalledWith(expect.stringContaining('seo'), { appended_language: true });
      expect(emitter.emit.mock.calls.filter(([n]) => n === ARTIST_PUBLIC_PAGES_CHANGED_EVENT)).toHaveLength(1);
      // AC-6: nothing logged on that operation.
      expect(featuredLines(lines)).toHaveLength(0);
    });

    it('AC-5/AC-6: a failed drop still succeeds, logs one error line with the step, and still emits the event', async () => {
      const { service, repository, emitter, lines } = build({ featured: true, deleteRejects: true });

      await expect(service.update(ID, updateBody)).resolves.toEqual({ id: ID });
      expect(repository.updateById).toHaveBeenCalledTimes(1);

      const own = featuredLines(lines);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({
        level: 'error',
        message: 'Featured portfolio cache invalidation failed',
        channel: 'portfolios',
        operation: OPERATION,
      });
      expect(own[0].extra).toEqual(
        expect.objectContaining({
          step: 'redis-delete',
          portfolio_id: ID,
          user_id: OWNER,
          trigger: 'update',
          error_name: 'ReplyError',
        }),
      );
      // The error message (could carry connection detail) is not logged.
      expect(JSON.stringify(own)).not.toContain('secret-detail');
      expect(homepageEmits(emitter)).toHaveLength(1);
    });

    it('AC-6: a successful invalidation writes exactly one info line with the ids and trigger', async () => {
      const { service, lines } = build({ featured: true });

      await service.update(ID, updateBody);

      const own = featuredLines(lines);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({
        level: 'info',
        message: 'Featured portfolio cache invalidated',
        channel: 'portfolios',
        operation: OPERATION,
      });
      expect(own[0].extra).toEqual({ portfolio_id: ID, user_id: OWNER, trigger: 'update' });
    });
  });

  describe('updateStatus()', () => {
    it('AC-3: a featured portfolio drops the key and emits once, with trigger status', async () => {
      const { service, helpers, emitter, lines, order } = build({ featured: true });

      await expect(service.updateStatus(ID, { is_active: false } as never)).resolves.toEqual({
        id: ID,
        is_highlight: false,
        is_active: false,
      });

      expect(featuredDrops(helpers)).toEqual([[FEATURED_KEY]]);
      expect(homepageEmits(emitter)).toHaveLength(1);
      expect(order.indexOf('write')).toBeLessThan(order.indexOf('drop'));
      expect(order.indexOf('drop')).toBeLessThan(order.indexOf(`emit:${HOMEPAGE_CHANGED_EVENT}`));
      expect(featuredLines(lines)[0].extra).toEqual(expect.objectContaining({ trigger: 'status' }));
    });

    it('AC-3: is_highlight alone also invalidates a featured portfolio', async () => {
      const { service, helpers, emitter } = build({
        featured: true,
        statusWrite: { id: ID, is_highlight: true, is_active: true },
      });

      await service.updateStatus(ID, { is_highlight: true } as never);

      expect(featuredDrops(helpers)).toHaveLength(1);
      expect(homepageEmits(emitter)).toHaveLength(1);
    });

    it('AC-3: a non-featured portfolio does neither', async () => {
      const { service, helpers, emitter, lines } = build({ featured: false });

      await service.updateStatus(ID, { is_active: false } as never);

      expect(featuredDrops(helpers)).toHaveLength(0);
      expect(homepageEmits(emitter)).toHaveLength(0);
      expect(featuredLines(lines)).toHaveLength(0);
    });

    it('AC-3: a featured portfolio whose write changed nothing (null) does neither', async () => {
      const { service, repository, helpers, emitter, lines } = build({ featured: true, statusWrite: null });

      await expect(service.updateStatus(ID, { is_active: true } as never)).resolves.toEqual({
        id: ID,
        is_highlight: false,
        is_active: true,
      });

      expect(repository.updateStatus).toHaveBeenCalledTimes(1);
      expect(featuredDrops(helpers)).toHaveLength(0);
      expect(homepageEmits(emitter)).toHaveLength(0);
      expect(featuredLines(lines)).toHaveLength(0);
    });

    it('AC-5: a failed drop still returns the normal result, logs one error line and emits', async () => {
      const { service, emitter, lines } = build({ featured: true, deleteRejects: true });

      await expect(service.updateStatus(ID, { is_active: false } as never)).resolves.toEqual({
        id: ID,
        is_highlight: false,
        is_active: false,
      });

      const own = featuredLines(lines);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ level: 'error', message: 'Featured portfolio cache invalidation failed' });
      expect(own[0].extra).toEqual(expect.objectContaining({ step: 'redis-delete', trigger: 'status', portfolio_id: ID, user_id: OWNER }));
      expect(homepageEmits(emitter)).toHaveLength(1);
    });
  });

  describe('delete()', () => {
    it('AC-4: a featured portfolio drops the key and emits once, after the row is deleted', async () => {
      const { service, helpers, emitter, order, lines } = build({ featured: true });

      await service.delete(ID);

      expect(featuredDrops(helpers)).toEqual([[FEATURED_KEY]]);
      expect(homepageEmits(emitter)).toHaveLength(1);
      expect(order.indexOf('write')).toBeLessThan(order.indexOf('drop'));
      expect(order.indexOf('drop')).toBeLessThan(order.indexOf(`emit:${HOMEPAGE_CHANGED_EVENT}`));
      expect(featuredLines(lines)[0].extra).toEqual({ portfolio_id: ID, user_id: OWNER, trigger: 'delete' });
    });

    it('AC-4: a non-featured portfolio does neither', async () => {
      const { service, helpers, emitter, lines } = build({ featured: false });

      await service.delete(ID);

      expect(featuredDrops(helpers)).toHaveLength(0);
      expect(homepageEmits(emitter)).toHaveLength(0);
      expect(featuredLines(lines)).toHaveLength(0);
    });

    it('AC-5: a failed drop does not fail the delete, logs one error line and emits', async () => {
      const { service, repository, emitter, lines } = build({ featured: true, deleteRejects: true });

      await expect(service.delete(ID)).resolves.toBeUndefined();

      expect(repository.delete).toHaveBeenCalledTimes(1);
      const own = featuredLines(lines);
      expect(own).toHaveLength(1);
      expect(own[0]).toMatchObject({ level: 'error', message: 'Featured portfolio cache invalidation failed' });
      expect(own[0].extra).toEqual(expect.objectContaining({ step: 'redis-delete', trigger: 'delete' }));
      expect(homepageEmits(emitter)).toHaveLength(1);
    });
  });
});
