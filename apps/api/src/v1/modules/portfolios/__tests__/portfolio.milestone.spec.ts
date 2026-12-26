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
import { consoleRequestService } from 'src/common/testing/console-logger';
import { PortfolioService } from '../portfolio.service';

const OWNER = 7;

/** AC-8: which portfolio writes ask the recorder, and with what. The SQL predicate is the real gate. */
const build = (opts: { created?: Record<string, unknown>; current?: Record<string, unknown> | null; status?: unknown } = {}) => {
  const created = { id: 5, user_id: OWNER, slug: 'work', title: 'Work', is_active: true, ...opts.created };
  const current =
    opts.current === undefined
      ? { id: 5, user_id: OWNER, slug: 'work', is_highlight: false, is_active: true, thumbnail: null }
      : opts.current;
  const repository = {
    slugExists: vi.fn().mockResolvedValue(false),
    titleExists: vi.fn().mockResolvedValue(false),
    countHighlights: vi.fn().mockResolvedValue(0),
    create: vi.fn().mockResolvedValue(created),
    getOneCompact: vi.fn().mockResolvedValue(current),
    updateById: vi.fn().mockResolvedValue({ id: 5 }),
    updateStatus: vi.fn().mockResolvedValue(opts.status === undefined ? { id: 5, is_highlight: false, is_active: true } : opts.status),
  };
  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'user', { value: { id: OWNER, public_id: 'pub' }, configurable: true });
  const recorder = { recordFirstPortfolioPublished: vi.fn().mockResolvedValue(false) };
  const service = new PortfolioService(
    repository as never,
    requestService,
    { enforceEntityLimit: vi.fn().mockResolvedValue(undefined) } as never,
    { emit: vi.fn() } as never,
    { deleteCached: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    {
      resolveLayoutConfig: vi.fn().mockResolvedValue({ layout: { id: 1 }, config: {} }),
      persistConfig: vi.fn().mockResolvedValue(undefined),
    } as never,
    {} as never,
    recorder as never,
    { assertCategoriesAllowedForUser: vi.fn().mockResolvedValue([]) } as never,
  );
  return { service, repository, recorder };
};

const createRequest = (over: Record<string, unknown> = {}) =>
  ({ title: 'Work', user_id: OWNER, media: [{ id: 1 }], collections: [], ...over }) as never;
const updateRequest = (over: Record<string, unknown> = {}) =>
  ({ title: 'Work', media: [{ id: 1 }], collections: [], ...over }) as never;

describe('PortfolioService first_portfolio_published (AC-8)', () => {
  beforeEach(() => {
    for (const method of ['log', 'warn', 'error', 'debug'] as const) vi.spyOn(console, method).mockImplementation(() => undefined);
    vi.spyOn(JobDispatcher, 'createComputeUserMetricsJob').mockResolvedValue(undefined as never);
    vi.spyOn(JobDispatcher, 'createGenerateSingleEntityMetadataJob').mockResolvedValue(undefined as never);
  });
  afterEach(() => vi.restoreAllMocks());

  describe('create', () => {
    it('AC-8: an active portfolio asks the recorder with the owner, the new id and the create step', async () => {
      const { service, recorder } = build({ created: { id: 41, is_active: true } });
      await service.create(createRequest());
      expect(recorder.recordFirstPortfolioPublished).toHaveBeenCalledTimes(1);
      expect(recorder.recordFirstPortfolioPublished).toHaveBeenCalledWith(OWNER, 41, 'portfolio-create');
    });

    it('AC-8: an inactive portfolio never asks the recorder', async () => {
      const { service, recorder } = build({ created: { is_active: false } });
      await service.create(createRequest({ is_active: false }));
      expect(recorder.recordFirstPortfolioPublished).not.toHaveBeenCalled();
    });

    it('AC-11: the portfolio is returned even if the recorder (contractually never) resolves false', async () => {
      const { service } = build();
      await expect(service.create(createRequest())).resolves.toMatchObject({ id: 5 });
    });

    it('AC-8: a rejected create (title taken) records nothing', async () => {
      const { service, repository, recorder } = build();
      repository.titleExists.mockResolvedValue(true);
      await expect(service.create(createRequest())).rejects.toBeDefined();
      expect(recorder.recordFirstPortfolioPublished).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('AC-8: saving an active portfolio asks the recorder with the update step', async () => {
      const { service, recorder } = build();
      await service.update(5, updateRequest());
      expect(recorder.recordFirstPortfolioPublished).toHaveBeenCalledWith(OWNER, 5, 'portfolio-update');
    });

    it('AC-8: is_active:true in the request wins over an inactive stored row', async () => {
      const { service, recorder } = build({ current: { id: 5, user_id: OWNER, slug: 'work', is_highlight: false, is_active: false } });
      await service.update(5, updateRequest({ is_active: true }));
      expect(recorder.recordFirstPortfolioPublished).toHaveBeenCalledTimes(1);
    });

    it('AC-8: saving an inactive portfolio does not ask the recorder', async () => {
      const { service, recorder } = build({ current: { id: 5, user_id: OWNER, slug: 'work', is_highlight: false, is_active: false } });
      await service.update(5, updateRequest());
      expect(recorder.recordFirstPortfolioPublished).not.toHaveBeenCalled();
    });

    it('AC-8: deactivating in the same save does not ask the recorder', async () => {
      const { service, recorder } = build();
      await service.update(5, updateRequest({ is_active: false }));
      expect(recorder.recordFirstPortfolioPublished).not.toHaveBeenCalled();
    });

    it("AC-8: someone else's portfolio (rejected) records nothing", async () => {
      const { service, recorder } = build({ current: { id: 5, user_id: 999, slug: 'work', is_highlight: false, is_active: true } });
      await expect(service.update(5, updateRequest())).rejects.toBeDefined();
      expect(recorder.recordFirstPortfolioPublished).not.toHaveBeenCalled();
    });
  });

  describe('updateStatus', () => {
    it('AC-8: toggling on (is_active true in the result) asks the recorder with the status step', async () => {
      const { service, recorder } = build({ status: { id: 5, is_highlight: false, is_active: true } });
      await service.updateStatus(5, { is_active: true } as never);
      expect(recorder.recordFirstPortfolioPublished).toHaveBeenCalledWith(OWNER, 5, 'portfolio-status');
    });

    it('AC-8: toggling off does not ask the recorder', async () => {
      const { service, recorder } = build({ status: { id: 5, is_highlight: false, is_active: false } });
      await service.updateStatus(5, { is_active: false } as never);
      expect(recorder.recordFirstPortfolioPublished).not.toHaveBeenCalled();
    });

    it('AC-8: toggling off then on asks the recorder once, on the way on (the unique row makes a repeat a no-op)', async () => {
      const { service, recorder, repository } = build();
      repository.updateStatus.mockResolvedValueOnce({ id: 5, is_highlight: false, is_active: false });
      await service.updateStatus(5, { is_active: false } as never);
      repository.updateStatus.mockResolvedValueOnce({ id: 5, is_highlight: false, is_active: true });
      await service.updateStatus(5, { is_active: true } as never);
      expect(recorder.recordFirstPortfolioPublished).toHaveBeenCalledTimes(1);
    });

    it('AC-8: a highlight-only change on an active portfolio is allowed to ask (SQL decides), the answer is returned unchanged', async () => {
      const { service } = build({ status: { id: 5, is_highlight: true, is_active: true } });
      await expect(service.updateStatus(5, { is_highlight: true } as never)).resolves.toEqual({
        id: 5,
        is_highlight: true,
        is_active: true,
      });
    });
  });
});
