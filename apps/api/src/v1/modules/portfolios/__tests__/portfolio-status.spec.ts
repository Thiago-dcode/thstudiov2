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

import { BadRequestException } from '@nestjs/common';
import { MAX_HIGHLIGHT_PORTFOLIOS } from '@repo/common-lib/constants/highlights';
import { CACHE_KEY_PORTFOLIO_SEO } from '@repo/common-lib/constants/cache';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT } from '@repo/common-lib/constants/events';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { ApiException } from 'src/common/exceptions/api-exception';
import { ArtistPublicPagesChangedEvent } from '../../edge-cache/events/artist-public-pages-changed.event';
import { PortfolioService, portfolioCacheKeys } from '../portfolio.service';

const OWNER = 7;
const SLUG = 'my-work';

type Current = { id: number; user_id: number; slug: string; is_highlight: boolean; is_active: boolean } | null;

const build = (opts: { current?: Current; highlightCount?: number; updated?: unknown } = {}) => {
  const lines: any[] = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((line: unknown) => {
      try {
        lines.push(JSON.parse(String(line)));
      } catch {
        /* not a log line */
      }
    });
  }
  const current: Current =
    opts.current === undefined
      ? { id: 5, user_id: OWNER, slug: SLUG, is_highlight: false, is_active: true }
      : opts.current;
  const emitter = { emit: vi.fn() };
  const repository = {
    getOneCompact: vi.fn().mockResolvedValue(current),
    countHighlights: vi.fn().mockResolvedValue(opts.highlightCount ?? 0),
    updateStatus: vi.fn().mockResolvedValue(opts.updated === undefined ? { id: 5, is_highlight: true, is_active: true } : opts.updated),
    updateById: vi.fn(),
  };
  const helpers = { deleteCached: vi.fn().mockResolvedValue(undefined) };
  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'user', { value: { id: OWNER }, configurable: true });
  const service = new PortfolioService(
    repository as never,
    requestService,
    {} as never,
    emitter as never,
    helpers as never,
    {} as never,
    {} as never,
    {} as never,
    { recordFirstPortfolioPublished: vi.fn().mockResolvedValue(false) } as never,
    { assertCategoriesAllowedForUser: vi.fn().mockResolvedValue([]) } as never,
  );
  return { service, repository, emitter, helpers, lines };
};

const criticals = (lines: any[]) => lines.filter((l) => String(l.level).toUpperCase() === 'CRITICAL');
const purges = (emitter: { emit: Mock }) =>
  emitter.emit.mock.calls.filter(([name]) => name === ARTIST_PUBLIC_PAGES_CHANGED_EVENT);

describe('PortfolioService.updateStatus', () => {
  afterEach(() => vi.restoreAllMocks());

  it('AC-13: passes only the sent keys to the repository and returns { id, is_highlight, is_active }', async () => {
    const { service, repository } = build({ updated: { id: 5, is_highlight: false, is_active: false } });
    const body = { is_active: false } as never;

    await expect(service.updateStatus(5, body)).resolves.toEqual({ id: 5, is_highlight: false, is_active: false });

    expect(repository.updateStatus).toHaveBeenCalledTimes(1);
    const [id, userId, input] = repository.updateStatus.mock.calls[0];
    expect([id, userId]).toEqual([5, OWNER]);
    expect(Object.keys(input)).toEqual(['is_active']);
    // The full-replace path must never be used for a toggle.
    expect(repository.updateById).not.toHaveBeenCalled();
  });

  it('AC-14: an empty body -> 400 and nothing is read or written', async () => {
    const { service, repository, emitter } = build();
    await expect(service.updateStatus(5, {} as never)).rejects.toBeInstanceOf(BadRequestException);
    expect(repository.getOneCompact).not.toHaveBeenCalled();
    expect(repository.updateStatus).not.toHaveBeenCalled();
    expect(emitter.emit).not.toHaveBeenCalled();
  });

  it('AC-15: turning highlight on at the limit -> maxHighlights, nothing written, no side effects', async () => {
    const { service, repository, emitter, helpers } = build({ highlightCount: MAX_HIGHLIGHT_PORTFOLIOS });
    const expected = ApiException.maxHighlights('x');

    const attempt = service.updateStatus(5, { is_highlight: true } as never);
    await expect(attempt).rejects.toBeInstanceOf(ApiException);
    await expect(attempt).rejects.toMatchObject({ status: expected.getStatus() });

    expect(repository.updateStatus).not.toHaveBeenCalled();
    expect(emitter.emit).not.toHaveBeenCalled();
    expect(helpers.deleteCached).not.toHaveBeenCalled();
  });

  it('AC-15: one below the limit is accepted', async () => {
    const { service, repository } = build({ highlightCount: MAX_HIGHLIGHT_PORTFOLIOS - 1 });
    await service.updateStatus(5, { is_highlight: true } as never);
    expect(repository.updateStatus).toHaveBeenCalledTimes(1);
  });

  it('AC-15: re-sending true for an already highlighted portfolio at the limit is accepted', async () => {
    const { service, repository } = build({
      current: { id: 5, user_id: OWNER, slug: SLUG, is_highlight: true, is_active: true },
      highlightCount: MAX_HIGHLIGHT_PORTFOLIOS,
      updated: null,
    });
    await expect(service.updateStatus(5, { is_highlight: true } as never)).resolves.toEqual({
      id: 5,
      is_highlight: true,
      is_active: true,
    });
    expect(repository.updateStatus).toHaveBeenCalledTimes(1);
  });

  it('AC-15: turning highlight OFF never hits the limit check', async () => {
    const { service, repository } = build({
      current: { id: 5, user_id: OWNER, slug: SLUG, is_highlight: true, is_active: true },
      highlightCount: MAX_HIGHLIGHT_PORTFOLIOS,
      updated: { id: 5, is_highlight: false, is_active: true },
    });
    await service.updateStatus(5, { is_highlight: false } as never);
    expect(repository.countHighlights).not.toHaveBeenCalled();
  });

  it("AC-16: another user's portfolio -> 400 'Portfolio not found', no write, one critical with step ownership", async () => {
    const { service, repository, emitter, lines } = build({
      current: { id: 5, user_id: 999, slug: SLUG, is_highlight: false, is_active: true },
    });

    const attempt = service.updateStatus(5, { is_active: false } as never);
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toThrow('Portfolio not found');

    expect(repository.updateStatus).not.toHaveBeenCalled();
    expect(emitter.emit).not.toHaveBeenCalled();
    const critical = criticals(lines);
    expect(critical).toHaveLength(1);
    expect(critical[0].operation).toBe('portfolio-status-update');
    expect(critical[0].extraInfo).toEqual(
      expect.objectContaining({ step: 'ownership', user_id: OWNER, portfolio_id: 5 }),
    );
    // Nothing about the real owner.
    expect(JSON.stringify(lines)).not.toContain('999');
  });

  it('AC-16: a non-existent id -> the same 400 and NO critical line', async () => {
    const { service, repository, lines } = build({ current: null });
    const attempt = service.updateStatus(404, { is_active: false } as never);
    await expect(attempt).rejects.toBeInstanceOf(BadRequestException);
    await expect(attempt).rejects.toThrow('Portfolio not found');
    expect(repository.updateStatus).not.toHaveBeenCalled();
    expect(criticals(lines)).toHaveLength(0);
  });

  it('AC-17: is_highlight sent and changed -> highlight-count cache cleared, SEO cache NOT, one purge', async () => {
    const { service, helpers, emitter } = build({ updated: { id: 5, is_highlight: true, is_active: true } });
    await service.updateStatus(5, { is_highlight: true } as never);

    expect(helpers.deleteCached).toHaveBeenCalledTimes(1);
    expect(helpers.deleteCached).toHaveBeenCalledWith(portfolioCacheKeys.highlightCount(OWNER));
    expect(purges(emitter)).toHaveLength(1);
    expect(purges(emitter)[0][1]).toBeInstanceOf(ArtistPublicPagesChangedEvent);
    expect(purges(emitter)[0][1]).toEqual(expect.objectContaining({ userId: OWNER }));
  });

  it('AC-17: is_active sent and changed -> SEO cache cleared (all languages), highlight cache NOT, one purge', async () => {
    const { service, helpers, emitter } = build({ updated: { id: 5, is_highlight: false, is_active: false } });
    await service.updateStatus(5, { is_active: false } as never);

    expect(helpers.deleteCached).toHaveBeenCalledTimes(1);
    expect(helpers.deleteCached).toHaveBeenCalledWith(CACHE_KEY_PORTFOLIO_SEO(OWNER, SLUG), {
      appended_language: true,
    });
    expect(purges(emitter)).toHaveLength(1);
  });

  it('AC-17: both fields sent -> both caches cleared and still a single purge', async () => {
    const { service, helpers, emitter } = build({ updated: { id: 5, is_highlight: true, is_active: false } });
    await service.updateStatus(5, { is_highlight: true, is_active: false } as never);

    expect(helpers.deleteCached).toHaveBeenCalledTimes(2);
    expect(helpers.deleteCached).toHaveBeenCalledWith(portfolioCacheKeys.highlightCount(OWNER));
    expect(helpers.deleteCached).toHaveBeenCalledWith(CACHE_KEY_PORTFOLIO_SEO(OWNER, SLUG), {
      appended_language: true,
    });
    expect(purges(emitter)).toHaveLength(1);
  });

  it('AC-17: a no-op (repository returns null) returns the current values with no cache delete and no emit', async () => {
    const { service, helpers, emitter, lines } = build({
      current: { id: 5, user_id: OWNER, slug: SLUG, is_highlight: false, is_active: true },
      updated: null,
    });
    await expect(service.updateStatus(5, { is_active: true } as never)).resolves.toEqual({
      id: 5,
      is_highlight: false,
      is_active: true,
    });
    expect(helpers.deleteCached).not.toHaveBeenCalled();
    expect(emitter.emit).not.toHaveBeenCalled();
    const done = lines.find((l) => l.message === 'Portfolio status updated');
    expect(done?.extraInfo).toEqual(expect.objectContaining({ changed: false }));
  });

  it('logging: started line lists the sent field names only; success line carries ids and changed', async () => {
    const { service, lines } = build({ updated: { id: 5, is_highlight: true, is_active: false } });
    await service.updateStatus(5, { is_highlight: true, is_active: false } as never);

    const flow = lines.filter((l) => l.operation === 'portfolio-status-update');
    const started = flow.find((l) => l.message === 'Portfolio status update started');
    const done = flow.find((l) => l.message === 'Portfolio status updated');
    expect(started.extraInfo).toEqual(expect.objectContaining({ user_id: OWNER, portfolio_id: 5 }));
    expect(String(started.extraInfo.fields)).toContain('is_highlight');
    expect(String(started.extraInfo.fields)).toContain('is_active');
    expect(done.extraInfo).toEqual(
      expect.objectContaining({ user_id: OWNER, portfolio_id: 5, is_highlight: true, is_active: false, changed: true }),
    );
    expect(criticals(lines)).toHaveLength(0);
  });
});
