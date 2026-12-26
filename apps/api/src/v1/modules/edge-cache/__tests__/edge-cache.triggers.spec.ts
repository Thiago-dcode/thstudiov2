import type { Mock } from 'vitest';
// Same reasons as the collection slug specs: no Redis lock, no real DB ownership query.
vi.mock('src/common/utils/user-lock', () => ({
  ENTITY_CREATE_LOCK_TTL_MS: 1000,
  withUserLock: (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn(),
}));
vi.mock('src/common/utils/owned-ids.util', () => ({
  assertOwnedIds: vi.fn().mockResolvedValue(undefined),
  classifyOwnedIds: vi.fn().mockResolvedValue({ missing: [], foreign: [] }),
}));
// `media.service` imports `users.service`, which builds a Stripe client at import time.
vi.mock('@repo/payments/services/payment-service/stripe', () => ({
  stripe: {},
  stripeWebhookSecret: '',
}));
vi.mock('@repo/common-lib/utils/uuid', () => ({
  generateUUID: vi.fn(async () => 'uuid'),
}));

import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { classifyOwnedIds } from 'src/common/utils/owned-ids.util';
import { ARTIST_PUBLIC_PAGES_CHANGED_EVENT } from '@repo/common-lib/constants/events';
import { AboutPageService } from '../../about-page/about-page.service';
import { AddressService } from '../../addresses/address.service';
import { CollectionService } from '../../collections/collection.service';
import { MediaService } from '../../media/media.service';
import { PortfolioService } from '../../portfolios/portfolio.service';
import { ServiceService } from '../../services/service.service';
import { ArtistPublicPagesChangedEvent } from '../events/artist-public-pages-changed.event';

/** RequestService mock: the caller, a silent logger and the real trace-carrier shape. */
const requestServiceFor = (user: Record<string, unknown>) =>
  ({
    user,
    log: () => new Proxy({}, { get: () => vi.fn() }),
    traceCarrier: () => ({ service: 'api' }),
  }) as never;

/**
 * The write paths that change what an artist's public pages render emit
 * `ARTIST_PUBLIC_PAGES_CHANGED_EVENT` with the owner's id, after the write (AC-13, AC-16).
 */
const OWNER = 7;

const buildEmitter = () => ({ emit: vi.fn() });

const purgeCalls = (emitter: ReturnType<typeof buildEmitter>) =>
  emitter.emit.mock.calls.filter(([name]) => name === ARTIST_PUBLIC_PAGES_CHANGED_EVENT);

const expectPurgeFor = (emitter: ReturnType<typeof buildEmitter>, userId: number, times = 1) => {
  const calls = purgeCalls(emitter);
  expect(calls).toHaveLength(times);
  for (const [, event] of calls) {
    expect(event).toBeInstanceOf(ArtistPublicPagesChangedEvent);
    expect(event).toEqual(expect.objectContaining({ userId }));
  }
};

/** Index of the first purge emit in the global call order, to compare with the write. */
const purgeOrder = (emitter: ReturnType<typeof buildEmitter>) => {
  const index = emitter.emit.mock.calls.findIndex(([name]) => name === ARTIST_PUBLIC_PAGES_CHANGED_EVENT);
  return emitter.emit.mock.invocationCallOrder[index];
};

const helpers = () => ({
  deleteCached: vi.fn().mockResolvedValue(undefined),
  deleteManyCached: vi.fn().mockResolvedValue(undefined),
  deleteAsset: vi.fn().mockResolvedValue(undefined),
  deleteDirectory: vi.fn().mockResolvedValue(undefined),
  getAsset: vi.fn(async (path: string) => path),
  cacheRemember: vi.fn(),
});

describe('edge purge triggers', () => {
  beforeEach(() => {
    for (const method of [
      'createComputeUserMetricsJob',
      'createGenerateSingleEntityMetadataJob',
      'createOrUpdateUserNotificationJob',
      'createOrUpdateLocationJob',
      'createSetVideoThumbnailJob',
      'createPurgeArtistEdgeCacheJob',
    ] as const) {
      vi.spyOn(JobDispatcher, method).mockResolvedValue(undefined);
    }
  });

  afterEach(() => vi.restoreAllMocks());

  describe('CollectionService', () => {
    const build = () => {
      const emitter = buildEmitter();
      const repository = {
        slugExists: vi.fn().mockResolvedValue(false),
        titleExists: vi.fn().mockResolvedValue(false),
        create: vi.fn(async (input) => ({ id: 42, ...input })),
        updateById: vi.fn(async (id, input) => ({ id, ...input })),
        getOneCompact: vi
          .fn()
          .mockResolvedValue({ id: 42, user_id: OWNER, slug: 'work', is_highlight: false }),
        countHighlights: vi.fn().mockResolvedValue(0),
        delete: vi.fn().mockResolvedValue(undefined),
      };
      const service = new CollectionService(
        repository as never,
        requestServiceFor({ id: OWNER }),
        { enforceEntityLimit: vi.fn() } as never,
        helpers() as never,
        {} as never,
        emitter as never,
        { recordFirstCollectionCreated: vi.fn().mockResolvedValue(false) } as never,
      );
      return { service, repository, emitter };
    };
    const media = [{ id: 1, position: 1 }];

    it('create', async () => {
      const { service, repository, emitter } = build();
      await service.create({ title: 'Work', user_id: OWNER, media } as never);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.create.mock.invocationCallOrder[0]);
    });

    it('update', async () => {
      const { service, repository, emitter } = build();
      await service.update(42, { title: 'Work 2', media } as never);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.updateById.mock.invocationCallOrder[0]);
    });

    it('delete', async () => {
      const { service, repository, emitter } = build();
      await service.delete(42);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.delete.mock.invocationCallOrder[0]);
    });

    it('not on a refused update', async () => {
      const { service, emitter } = build();
      await expect(service.update(42, { title: 'x', media: [] } as never)).rejects.toThrow();
      expect(purgeCalls(emitter)).toHaveLength(0);
    });

    it('AC-7: updatePositions purges the owner once, after the write; not on a no-op', async () => {
      const { service, repository, emitter } = build();
      const updatePositions = vi.fn().mockResolvedValue(2);
      Object.assign(repository, { updatePositions });
      (classifyOwnedIds as Mock).mockResolvedValueOnce({ missing: [], foreign: [] });
      await service.updatePositions({ items: [{ module_id: 42, position: 0 }] } as never);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(updatePositions.mock.invocationCallOrder[0]);

      const noop = build();
      Object.assign(noop.repository, { updatePositions: vi.fn().mockResolvedValue(0) });
      await noop.service.updatePositions({ items: [{ module_id: 42, position: 0 }] } as never);
      expect(purgeCalls(noop.emitter)).toHaveLength(0);
    });

    it('AC-7: updatePositions does not purge on a refused (foreign) request', async () => {
      const { service, repository, emitter } = build();
      Object.assign(repository, { updatePositions: vi.fn() });
      (classifyOwnedIds as Mock).mockResolvedValueOnce({ missing: [], foreign: [42] });
      await expect(
        service.updatePositions({ items: [{ module_id: 42, position: 0 }] } as never),
      ).rejects.toThrow();
      expect(purgeCalls(emitter)).toHaveLength(0);
    });

    it('AC-15: updateStatus purges the owner once when changed, never on a no-op', async () => {
      const { service, repository, emitter } = build();
      const updateStatus = vi.fn().mockResolvedValue({ id: 42, is_highlight: false, is_active: false });
      Object.assign(repository, { updateStatus });
      await service.updateStatus(42, { is_active: false } as never);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(updateStatus.mock.invocationCallOrder[0]);

      const noop = build();
      Object.assign(noop.repository, { updateStatus: vi.fn().mockResolvedValue(null) });
      await noop.service.updateStatus(42, { is_active: true } as never);
      expect(purgeCalls(noop.emitter)).toHaveLength(0);
    });
  });

  describe('PortfolioService', () => {
    it('delete', async () => {
      const emitter = buildEmitter();
      const repository = {
        getOneCompact: vi.fn().mockResolvedValue({ id: 3, user_id: OWNER, thumbnail: null }),
        delete: vi.fn().mockResolvedValue(undefined),
        exists: vi.fn().mockResolvedValue(false),
      };
      const service = new PortfolioService(
        repository as never,
        requestServiceFor({ id: OWNER }),
        {} as never,
        emitter as never,
        helpers() as never,
        {} as never,
        {} as never,
        {} as never,
        { recordFirstPortfolioPublished: vi.fn().mockResolvedValue(false) } as never,
        { assertCategoriesAllowedForUser: vi.fn().mockResolvedValue([]) } as never,
      );

      await service.delete(3);

      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.delete.mock.invocationCallOrder[0]);
    });

    const buildSortable = (repositoryOverrides: Record<string, unknown> = {}) => {
      const emitter = buildEmitter();
      const repository = {
        updatePositions: vi.fn().mockResolvedValue(2),
        updateStatus: vi.fn().mockResolvedValue({ id: 3, is_highlight: false, is_active: false }),
        getOneCompact: vi.fn().mockResolvedValue({
          id: 3,
          user_id: OWNER,
          slug: 'work',
          is_highlight: false,
          is_active: true,
        }),
        countHighlights: vi.fn().mockResolvedValue(0),
        ...repositoryOverrides,
      };
      const service = new PortfolioService(
        repository as never,
        requestServiceFor({ id: OWNER }),
        {} as never,
        emitter as never,
        helpers() as never,
        {} as never,
        {} as never,
        {} as never,
        { recordFirstPortfolioPublished: vi.fn().mockResolvedValue(false) } as never,
        { assertCategoriesAllowedForUser: vi.fn().mockResolvedValue([]) } as never,
      );
      return { service, repository, emitter };
    };

    it('AC-8: updatePositions purges the owner once, after the write', async () => {
      const { service, repository, emitter } = buildSortable();
      await service.updatePositions({
        items: [
          { module_id: 3, position: 0 },
          { module_id: 4, position: 1 },
        ],
      } as never);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.updatePositions.mock.invocationCallOrder[0]);
    });

    it('AC-8: updatePositions does not purge on a no-op (nothing changed)', async () => {
      const { service, emitter } = buildSortable({ updatePositions: vi.fn().mockResolvedValue(0) });
      await service.updatePositions({ items: [{ module_id: 3, position: 0 }] } as never);
      expect(purgeCalls(emitter)).toHaveLength(0);
    });

    it('AC-8: updatePositions does not purge on a refused (foreign id) request', async () => {
      const { classifyOwnedIds } = ((await import('src/common/utils/owned-ids.util')) as any);
      classifyOwnedIds.mockResolvedValueOnce({ missing: [], foreign: [3] });
      const { service, repository, emitter } = buildSortable();
      await expect(
        service.updatePositions({ items: [{ module_id: 3, position: 0 }] } as never),
      ).rejects.toThrow();
      expect(repository.updatePositions).not.toHaveBeenCalled();
      expect(purgeCalls(emitter)).toHaveLength(0);
    });

    it('AC-17: updateStatus purges the owner once, after the write', async () => {
      const { service, repository, emitter } = buildSortable();
      await service.updateStatus(3, { is_active: false } as never);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.updateStatus.mock.invocationCallOrder[0]);
    });

    it('AC-17: updateStatus does not purge on a no-op, a refused or an empty request', async () => {
      const noop = buildSortable({ updateStatus: vi.fn().mockResolvedValue(null) });
      await noop.service.updateStatus(3, { is_active: true } as never);
      expect(purgeCalls(noop.emitter)).toHaveLength(0);

      const foreign = buildSortable({
        getOneCompact: vi.fn().mockResolvedValue({ id: 3, user_id: 999, slug: 'work', is_highlight: false }),
      });
      await expect(foreign.service.updateStatus(3, { is_active: false } as never)).rejects.toThrow();
      expect(purgeCalls(foreign.emitter)).toHaveLength(0);

      const empty = buildSortable();
      await expect(empty.service.updateStatus(3, {} as never)).rejects.toThrow();
      expect(purgeCalls(empty.emitter)).toHaveLength(0);
    });
  });

  describe('ServiceService', () => {
    it('update', async () => {
      const emitter = buildEmitter();
      const repository = {
        getOneCompact: vi
          .fn()
          .mockResolvedValue({ id: 5, user_id: OWNER, slug: 'shoot', is_highlight: false }),
        titleExists: vi.fn().mockResolvedValue(false),
        countHighlights: vi.fn().mockResolvedValue(0),
        updateById: vi.fn(async (id, input) => ({ id, ...input })),
      };
      const service = new ServiceService(
        repository as never,
        requestServiceFor({ id: OWNER }),
        {} as never,
        helpers() as never,
        {} as never,
        emitter as never,
      );

      await service.update(5, { title: 'Shoot' } as never);

      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.updateById.mock.invocationCallOrder[0]);
    });

    const buildSortable = (repositoryOverrides: Record<string, unknown> = {}) => {
      const emitter = buildEmitter();
      const repository = {
        updatePositions: vi.fn().mockResolvedValue(2),
        updateStatus: vi.fn().mockResolvedValue({ id: 5, is_highlight: false, is_active: false }),
        getOneCompact: vi.fn().mockResolvedValue({
          id: 5,
          user_id: OWNER,
          slug: 'shoot',
          is_highlight: false,
          is_active: true,
        }),
        countHighlights: vi.fn().mockResolvedValue(0),
        ...repositoryOverrides,
      };
      const service = new ServiceService(
        repository as never,
        requestServiceFor({ id: OWNER }),
        {} as never,
        helpers() as never,
        {} as never,
        emitter as never,
      );
      return { service, repository, emitter };
    };

    it('AC-7: updatePositions purges the owner once, after the write', async () => {
      const { service, repository, emitter } = buildSortable();
      await service.updatePositions({
        items: [
          { module_id: 5, position: 0 },
          { module_id: 6, position: 1 },
        ],
      } as never);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.updatePositions.mock.invocationCallOrder[0]);
    });

    it('AC-7: updatePositions does not purge on a no-op or a refused (foreign id) request', async () => {
      const noop = buildSortable({ updatePositions: vi.fn().mockResolvedValue(0) });
      await noop.service.updatePositions({ items: [{ module_id: 5, position: 0 }] } as never);
      expect(purgeCalls(noop.emitter)).toHaveLength(0);

      const { classifyOwnedIds } = ((await import('src/common/utils/owned-ids.util')) as any);
      classifyOwnedIds.mockResolvedValueOnce({ missing: [], foreign: [5] });
      const refused = buildSortable();
      await expect(
        refused.service.updatePositions({ items: [{ module_id: 5, position: 0 }] } as never),
      ).rejects.toThrow();
      expect(refused.repository.updatePositions).not.toHaveBeenCalled();
      expect(purgeCalls(refused.emitter)).toHaveLength(0);
    });

    it('AC-15: updateStatus purges the owner once, after the write', async () => {
      const { service, repository, emitter } = buildSortable();
      await service.updateStatus(5, { is_active: false } as never);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.updateStatus.mock.invocationCallOrder[0]);
    });

    it('AC-15: updateStatus does not purge on a no-op, a refused or an empty request', async () => {
      const noop = buildSortable({ updateStatus: vi.fn().mockResolvedValue(null) });
      await noop.service.updateStatus(5, { is_active: true } as never);
      expect(purgeCalls(noop.emitter)).toHaveLength(0);

      const foreign = buildSortable({
        getOneCompact: vi.fn().mockResolvedValue({ id: 5, user_id: 999, slug: 'shoot', is_highlight: false }),
      });
      await expect(foreign.service.updateStatus(5, { is_active: false } as never)).rejects.toThrow();
      expect(purgeCalls(foreign.emitter)).toHaveLength(0);

      const empty = buildSortable();
      await expect(empty.service.updateStatus(5, {} as never)).rejects.toThrow();
      expect(purgeCalls(empty.emitter)).toHaveLength(0);
    });
  });

  describe('AboutPageService', () => {
    it('update', async () => {
      const emitter = buildEmitter();
      const repository = {
        getOneById: vi.fn().mockResolvedValue({ id: 9, user_id: OWNER, photo: null }),
        updateAndGet: vi.fn(async (id, data) => ({ id, ...data })),
      };
      const service = new AboutPageService(
        repository as never,
        helpers() as never,
        {} as never,
        requestServiceFor({ id: OWNER }),
        emitter as never,
      );

      await service.update(9, { content: 'Hi' } as never);

      expectPurgeFor(emitter, OWNER);
    });
  });

  describe('AddressService', () => {
    const build = (address: { user_id: number | null; client_id: number | null }) => {
      const emitter = buildEmitter();
      const before = { id: 1, city: 'Madrid', state: null, country: null, ...address };
      const repository = {
        getOneById: vi.fn().mockResolvedValue(before),
        updateAndGet: vi.fn(async (_id, patch) => ({ ...before, ...patch })),
      };
      const service = new AddressService(
        repository as never,
        requestServiceFor({ id: OWNER }),
        emitter as never,
      );
      return { service, emitter };
    };

    it("update of an artist's address", async () => {
      const { service, emitter } = build({ user_id: OWNER, client_id: null });
      // Same locality: no SEO stamp write (that would reach the database).
      await service.update(1, { formated_address: 'Gran Vía 1' } as never);
      expectPurgeFor(emitter, OWNER);
    });
  });

  describe('MediaService', () => {
    const build = () => {
      const emitter = buildEmitter();
      const rows = [
        { id: 1, user_id: OWNER, public_id: 'p1', blocked_at: null, requested_to_delete_at: null },
        { id: 2, user_id: OWNER, public_id: 'p2', blocked_at: null, requested_to_delete_at: null },
      ];
      const repository = {
        findById: vi.fn(async (id: number) => rows.find((row) => row.id === id)),
        findManyByIds: vi.fn().mockResolvedValue(rows),
        findDeletionRecordById: vi.fn(async (id: number) => {
          const row = rows.find((item) => item.id === id);
          return row ? { id: row.id, user_id: row.user_id, public_id: row.public_id, requested_to_delete_at: row.requested_to_delete_at } : null;
        }),
        findDeletionRecordsByIds: vi.fn(async (ids: number[]) => rows.filter((row) => ids.includes(row.id)).map((row) => ({
          id: row.id,
          user_id: row.user_id,
          public_id: row.public_id,
          requested_to_delete_at: row.requested_to_delete_at,
        }))),
        markForDeletion: vi.fn(async (id: number) => {
          const row = rows.find((item) => item.id === id);
          if (!row) return null;
          const newly_marked = !row.requested_to_delete_at;
          row.requested_to_delete_at ??= new Date();
          return {
            media: { id: row.id, user_id: row.user_id, public_id: row.public_id, requested_to_delete_at: row.requested_to_delete_at },
            newly_marked,
          };
        }),
        hasLiveMedia: vi.fn(async () => rows.some((row) => !row.requested_to_delete_at)),
        deleteById: vi.fn().mockResolvedValue(undefined),
        exists: vi.fn().mockResolvedValue(true),
        updateById: vi.fn(async (id, data) => ({ id, ...data })),
      };
      const service = new MediaService(
        repository as never,
        {} as never,
        requestServiceFor({ id: OWNER, public_id: 'owner' }),
        { deleteDirectory: vi.fn().mockResolvedValue(true) } as never,
        helpers() as never,
        emitter as never,
        {} as never,
        {} as never,
      );
      return { service, repository, emitter };
    };

    it('delete', async () => {
      const { service, emitter } = build();
      await service.delete(1);
      expectPurgeFor(emitter, OWNER);
    });

    it('deleteMany purges the owner once, not once per media', async () => {
      const { service, emitter } = build();
      await expect(service.deleteMany({ media: [1, 2] } as never)).resolves.toEqual({
        deleted: [1, 2],
        errors: [],
      });
      expectPurgeFor(emitter, OWNER, 1);
    });

    it('update', async () => {
      const { service, repository, emitter } = build();
      await service.update(1, { title: 'New title' } as never);
      expectPurgeFor(emitter, OWNER);
      expect(purgeOrder(emitter)).toBeGreaterThan(repository.updateById.mock.invocationCallOrder[0]);
    });
  });
});
