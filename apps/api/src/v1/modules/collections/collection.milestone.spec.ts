jest.mock('src/common/utils/user-lock', () => ({
  ENTITY_CREATE_LOCK_TTL_MS: 1000,
  withUserLock: (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn(),
}));
jest.mock('src/common/utils/owned-ids.util', () => ({
  assertOwnedIds: jest.fn().mockResolvedValue(undefined),
  classifyOwnedIds: jest.fn(),
}));
jest.mock('@repo/backend-lib/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));
jest.mock('@repo/common-lib/utils/generate-uuid', () => ({
  generateUUID: jest.fn(async () => 'uuid'),
}));

import { QueueHelper } from '@repo/backend-lib/utils';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { UserMilestonesService } from '../user-milestones/user-milestones.service';
import { CollectionService } from './collection.service';

const OWNER = 7;

type Current = Record<string, unknown> | null;

const build = (
  opts: {
    created?: Record<string, unknown>;
    current?: Current;
    status?: unknown;
    realRecorderRepo?: { recordFirstCollectionCreated: jest.Mock };
  } = {},
) => {
  const lines: any[] = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, method).mockImplementation((line: unknown) => {
      try {
        lines.push(JSON.parse(String(line)));
      } catch {
        /* not a log line */
      }
    });
  }
  const created = { id: 5, user_id: OWNER, slug: 'work', title: 'Work', is_active: true, ...opts.created };
  const current =
    opts.current === undefined
      ? { id: 5, user_id: OWNER, slug: 'work', is_highlight: false, is_active: true }
      : opts.current;
  const repository = {
    slugExists: jest.fn().mockResolvedValue(false),
    titleExists: jest.fn().mockResolvedValue(false),
    countHighlights: jest.fn().mockResolvedValue(0),
    create: jest.fn().mockResolvedValue(created),
    getOneCompact: jest.fn().mockResolvedValue(current),
    updateById: jest.fn().mockResolvedValue({ id: 5 }),
    updateStatus: jest
      .fn()
      .mockResolvedValue(opts.status === undefined ? { id: 5, is_highlight: false, is_active: true } : opts.status),
  };
  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'user', { value: { id: OWNER }, configurable: true });
  const stub = { recordFirstCollectionCreated: jest.fn().mockResolvedValue(false) };
  const recorder = opts.realRecorderRepo
    ? new UserMilestonesService(opts.realRecorderRepo as never, requestService)
    : stub;
  const service = new CollectionService(
    repository as never,
    requestService,
    { enforceEntityLimit: jest.fn().mockResolvedValue(undefined) } as never,
    { deleteCached: jest.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    { emit: jest.fn() } as never,
    recorder as never,
  );
  return { service, repository, recorder: stub, lines };
};

const createRequest = (over: Record<string, unknown> = {}) =>
  ({ title: 'Work', user_id: OWNER, media: [{ id: 1 }], ...over }) as never;
const updateRequest = (over: Record<string, unknown> = {}) => ({ title: 'Work', media: [{ id: 1 }], ...over }) as never;
const milestoneLines = (lines: any[]) => lines.filter((l) => l.channel === 'user-milestones');

describe('CollectionService first_collection_created', () => {
  beforeEach(() => {
    jest.spyOn(QueueHelper, 'createComputeUserMetricsJob').mockResolvedValue(undefined as never);
    jest.spyOn(QueueHelper, 'createGenerateSingleEntityMetadataJob').mockResolvedValue(undefined as never);
  });
  afterEach(() => jest.restoreAllMocks());

  describe('create', () => {
    it('AC-2: an active collection asks the recorder once with owner, new id and the create step', async () => {
      const { service, recorder } = build({ created: { id: 41 } });
      await service.create(createRequest());
      expect(recorder.recordFirstCollectionCreated).toHaveBeenCalledTimes(1);
      expect(recorder.recordFirstCollectionCreated).toHaveBeenCalledWith(OWNER, 41, 'collection-create');
    });

    it('AC-2: is_active omitted defaults to active and asks the recorder', async () => {
      const { service, recorder, repository } = build();
      await service.create(createRequest());
      expect(repository.create).toHaveBeenCalledWith(expect.objectContaining({ is_active: true }));
      expect(recorder.recordFirstCollectionCreated).toHaveBeenCalledTimes(1);
    });

    it('AC-3: is_active false never asks the recorder', async () => {
      const { service, recorder } = build({ created: { is_active: false } });
      await service.create(createRequest({ is_active: false }));
      expect(recorder.recordFirstCollectionCreated).not.toHaveBeenCalled();
    });

    it('AC-3: a rejected create (title taken) records nothing', async () => {
      const { service, repository, recorder } = build();
      repository.titleExists.mockResolvedValue(true);
      await expect(service.create(createRequest())).rejects.toBeDefined();
      expect(recorder.recordFirstCollectionCreated).not.toHaveBeenCalled();
    });

    it('AC-3: a rejected create (cap reached) records nothing', async () => {
      const { service, recorder } = build();
      // Re-point the limit stub of this service through a fresh build with a rejecting limiter.
      const limited = new CollectionService(
        { slugExists: jest.fn().mockResolvedValue(false), titleExists: jest.fn().mockResolvedValue(false), countHighlights: jest.fn().mockResolvedValue(0) } as never,
        consoleRequestService(),
        { enforceEntityLimit: jest.fn().mockRejectedValue(new Error('cap')) } as never,
        {} as never,
        {} as never,
        { emit: jest.fn() } as never,
        recorder as never,
      );
      await expect(limited.create(createRequest())).rejects.toBeDefined();
      expect(service).toBeDefined();
      expect(recorder.recordFirstCollectionCreated).not.toHaveBeenCalled();
    });

    it('AC-3: a create with no media records nothing', async () => {
      const { service, recorder } = build();
      await expect(service.create(createRequest({ media: [] }))).rejects.toBeDefined();
      expect(recorder.recordFirstCollectionCreated).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('AC-5: saving an active collection asks the recorder with the update step', async () => {
      const { service, recorder } = build();
      await service.update(5, updateRequest());
      expect(recorder.recordFirstCollectionCreated).toHaveBeenCalledWith(OWNER, 5, 'collection-update');
    });

    it('AC-5: is_active true in the request wins over an inactive stored row', async () => {
      const { service, recorder } = build({
        current: { id: 5, user_id: OWNER, slug: 'work', is_highlight: false, is_active: false },
      });
      await service.update(5, updateRequest({ is_active: true }));
      expect(recorder.recordFirstCollectionCreated).toHaveBeenCalledTimes(1);
      expect(recorder.recordFirstCollectionCreated).toHaveBeenCalledWith(OWNER, 5, 'collection-update');
    });

    it('AC-5: saving a stored-inactive collection does not ask the recorder', async () => {
      const { service, recorder } = build({
        current: { id: 5, user_id: OWNER, slug: 'work', is_highlight: false, is_active: false },
      });
      await service.update(5, updateRequest());
      expect(recorder.recordFirstCollectionCreated).not.toHaveBeenCalled();
    });

    it('AC-5: deactivating in the same save does not ask the recorder', async () => {
      const { service, recorder } = build();
      await service.update(5, updateRequest({ is_active: false }));
      expect(recorder.recordFirstCollectionCreated).not.toHaveBeenCalled();
    });

    it('AC-5: not found records nothing', async () => {
      const { service, recorder } = build({ current: null });
      await expect(service.update(5, updateRequest())).rejects.toBeDefined();
      expect(recorder.recordFirstCollectionCreated).not.toHaveBeenCalled();
    });

    it("AC-5: someone else's collection (rejected) records nothing", async () => {
      const { service, recorder } = build({
        current: { id: 5, user_id: 999, slug: 'work', is_highlight: false, is_active: true },
      });
      await expect(service.update(5, updateRequest())).rejects.toBeDefined();
      expect(recorder.recordFirstCollectionCreated).not.toHaveBeenCalled();
    });
  });

  describe('updateStatus', () => {
    it('AC-6: a result with is_active true asks the recorder with (userId, id, status step)', async () => {
      const { service, recorder } = build({ status: { id: 5, is_highlight: false, is_active: true } });
      await service.updateStatus(5, { is_active: true } as never);
      expect(recorder.recordFirstCollectionCreated).toHaveBeenCalledWith(OWNER, 5, 'collection-status');
    });

    it('AC-6: a result with is_active false does not ask the recorder', async () => {
      const { service, recorder } = build({ status: { id: 5, is_highlight: false, is_active: false } });
      await service.updateStatus(5, { is_active: false } as never);
      expect(recorder.recordFirstCollectionCreated).not.toHaveBeenCalled();
    });

    it('AC-4: toggling off then on asks the recorder only on the way on', async () => {
      const { service, recorder, repository } = build();
      repository.updateStatus.mockResolvedValueOnce({ id: 5, is_highlight: false, is_active: false });
      await service.updateStatus(5, { is_active: false } as never);
      repository.updateStatus.mockResolvedValueOnce({ id: 5, is_highlight: false, is_active: true });
      await service.updateStatus(5, { is_active: true } as never);
      expect(recorder.recordFirstCollectionCreated).toHaveBeenCalledTimes(1);
    });

    it('AC-6: the status object is returned unchanged', async () => {
      const { service } = build({ status: { id: 5, is_highlight: true, is_active: true } });
      await expect(service.updateStatus(5, { is_highlight: true } as never)).resolves.toEqual({
        id: 5,
        is_highlight: true,
        is_active: true,
      });
    });
  });

  describe('failure and logging with the real recorder (AC-8, AC-9)', () => {
    const SECRET = 'victim@example.com';
    const failing = () => ({
      recordFirstCollectionCreated: jest.fn().mockRejectedValue(new TypeError(`bad sql for ${SECRET}`)),
    });

    it('AC-8: create still resolves with the collection and logs one warn line', async () => {
      const { service, lines } = build({ created: { id: 41 }, realRecorderRepo: failing() });
      await expect(service.create(createRequest())).resolves.toMatchObject({ id: 41 });
      const found = milestoneLines(lines);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({
        level: 'WARN',
        message: 'Milestone record failed',
        channel: 'user-milestones',
        operation: 'milestone-record',
        extraInfo: {
          user_id: OWNER,
          milestone: 'first_collection_created',
          step: 'collection-create',
          collection_id: 41,
          error_name: 'TypeError',
        },
      });
      expect(JSON.stringify(found)).not.toContain(SECRET);
      expect(JSON.stringify(found)).not.toContain('bad sql');
    });

    it('AC-8: update still resolves and logs the update step', async () => {
      const { service, lines } = build({ realRecorderRepo: failing() });
      await expect(service.update(5, updateRequest())).resolves.toEqual({ id: 5 });
      const found = milestoneLines(lines);
      expect(found).toHaveLength(1);
      expect(found[0].extraInfo).toMatchObject({ step: 'collection-update', collection_id: 5, error_name: 'TypeError' });
    });

    it('AC-8: updateStatus still resolves unchanged and logs the status step', async () => {
      const { service, lines } = build({ realRecorderRepo: failing() });
      await expect(service.updateStatus(5, { is_active: true } as never)).resolves.toEqual({
        id: 5,
        is_highlight: false,
        is_active: true,
      });
      const found = milestoneLines(lines);
      expect(found).toHaveLength(1);
      expect(found[0].extraInfo).toMatchObject({ step: 'collection-status', collection_id: 5 });
    });

    it('AC-9: an inserted row writes exactly one info "Milestone recorded" line', async () => {
      const repo = { recordFirstCollectionCreated: jest.fn().mockResolvedValue(true) };
      const { service, lines } = build({ created: { id: 41 }, realRecorderRepo: repo });
      await service.create(createRequest());
      expect(repo.recordFirstCollectionCreated).toHaveBeenCalledWith(OWNER, 41);
      const found = milestoneLines(lines);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({
        level: 'INFO',
        message: 'Milestone recorded',
        channel: 'user-milestones',
        operation: 'milestone-record',
        extraInfo: { user_id: OWNER, milestone: 'first_collection_created', step: 'collection-create', collection_id: 41 },
      });
    });

    it('AC-4, AC-9: a conflict (false) writes no milestone line', async () => {
      const repo = { recordFirstCollectionCreated: jest.fn().mockResolvedValue(false) };
      const { service, lines } = build({ realRecorderRepo: repo });
      await service.create(createRequest());
      expect(milestoneLines(lines)).toHaveLength(0);
    });
  });
});
