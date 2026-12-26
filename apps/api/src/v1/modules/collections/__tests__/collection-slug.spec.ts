import type { Mock } from 'vitest';
// Media ownership is covered by owned-ids.util.spec; here it would reach the real DB client.
vi.mock('src/common/utils/user-lock', () => ({
  ENTITY_CREATE_LOCK_TTL_MS: 1000,
  withUserLock: (_key: string, _ttl: number, fn: () => Promise<unknown>) => fn(),
}));
vi.mock('src/common/utils/owned-ids.util', () => ({
  assertOwnedIds: vi.fn().mockResolvedValue(undefined),
}));

import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, TestingModule } from '@nestjs/testing';
import { JobDispatcher } from '@repo/messaging/job-dispatcher';
import { API_ERRORS } from '@repo/common-lib/constants/api-errors';
import { ApiException } from 'src/common/exceptions/api-exception';
import { Helpers } from 'src/common/services/helpers.service';
import { RequestService } from 'src/common/services/request.service';
import { PublicViewerService } from 'src/common/services/public-viewer.service';
import { CollectionRepository } from '../collection.repository';
import { CollectionService } from '../collection.service';
import { UserExtraDataService } from '../../user-extra-data/user-extra-data.service';
import { UserMilestonesService } from '../../user-milestones/user-milestones.service';

/**
 * Covers the invariants of title-derived, per-user-unique, creation-frozen slugs.
 * Collections stand in for all three entities (portfolios/services/collections share the
 * shape); they are the cheapest to exercise since they have no thumbnail upload.
 */
describe('CollectionService slug derivation', () => {
  let service: CollectionService;
  let collectionRepository: {
    slugExists: Mock;
    titleExists: Mock;
    create: Mock;
    updateById: Mock;
    getOneCompact: Mock;
    countHighlights: Mock;
  };

  const USER_ID = 7;
  const media = [{ id: 1, position: 1 }];

  beforeEach(async () => {
    vi.spyOn(JobDispatcher, 'createComputeUserMetricsJob').mockResolvedValue(undefined);
    vi
      .spyOn(JobDispatcher, 'createGenerateSingleEntityMetadataJob')
      .mockResolvedValue(undefined);

    collectionRepository = {
      slugExists: vi.fn().mockResolvedValue(false),
      titleExists: vi.fn().mockResolvedValue(false),
      create: vi.fn(async (input) => ({ id: 42, ...input })),
      updateById: vi.fn(async (id, input) => ({ id, ...input })),
      getOneCompact: vi.fn(),
      countHighlights: vi.fn().mockResolvedValue(0),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CollectionService,
        { provide: CollectionRepository, useValue: collectionRepository },
        { provide: RequestService, useValue: { user: { id: USER_ID }, log: () => new Proxy({}, { get: () => vi.fn() }), traceCarrier: () => ({ service: 'api' }) } },
        {
          provide: UserExtraDataService,
          useValue: { enforceUserLimits: vi.fn(), enforceEntityLimit: vi.fn() },
        },
        {
          provide: Helpers,
          useValue: {
            deleteCached: vi.fn(),
            deleteManyCached: vi.fn(),
            cacheRemember: vi.fn(),
          },
        },
        { provide: PublicViewerService, useValue: { canSeeHidden: vi.fn() } },
        { provide: EventEmitter2, useValue: { emit: vi.fn() } },
        {
          provide: UserMilestonesService,
          useValue: { recordFirstCollectionCreated: vi.fn().mockResolvedValue(false) },
        },
      ],
    }).compile();

    service = module.get(CollectionService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('create', () => {
    it('derives the slug from the title', async () => {
      await service.create({
        title: 'My Work',
        user_id: USER_ID,
        media,
      } as never);

      expect(collectionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ slug: 'my-work' }),
      );
    });

    it('ignores any slug the client smuggles in and derives from the title', async () => {
      await service.create({
        title: 'My Work',
        slug: 'client-chosen-slug',
        user_id: USER_ID,
        media,
      } as never);

      expect(collectionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ slug: 'my-work' }),
      );
    });

    it('appends a suffix when the derived slug is taken by the same user', async () => {
      collectionRepository.slugExists.mockImplementation(
        async (candidate: string) => candidate === 'my-work',
      );

      await service.create({
        title: 'My  Work!',
        user_id: USER_ID,
        media,
      } as never);

      expect(collectionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ slug: 'my-work-2' }),
      );
    });

    it('scopes the collision check to the owning user', async () => {
      await service.create({
        title: 'My Work',
        user_id: USER_ID,
        media,
      } as never);

      expect(collectionRepository.slugExists).toHaveBeenCalledWith(
        'my-work',
        USER_ID,
      );
    });

    it('falls back to the entity prefix for a title with no Latin characters', async () => {
      await service.create({
        title: 'Привет',
        user_id: USER_ID,
        media,
      } as never);

      expect(collectionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ slug: 'collection' }),
      );
    });

    it('folds diacritics rather than stripping the accented letters', async () => {
      await service.create({
        title: 'Ação Café',
        user_id: USER_ID,
        media,
      } as never);

      expect(collectionRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ slug: 'acao-cafe' }),
      );
    });

    it('rejects a duplicate title before doing any other work', async () => {
      collectionRepository.titleExists.mockResolvedValue(true);

      await expect(
        service.create({ title: 'My Work', user_id: USER_ID, media } as never),
      ).rejects.toMatchObject({
        API_ERROR_CODE: API_ERRORS.TITLE_ALREADY_EXISTS,
      });

      expect(collectionRepository.slugExists).not.toHaveBeenCalled();
      expect(collectionRepository.create).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    const existing = {
      id: 42,
      user_id: USER_ID,
      title: 'My Work',
      slug: 'my-work',
      is_highlight: false,
    };

    beforeEach(() => {
      collectionRepository.getOneCompact.mockResolvedValue(existing);
    });

    it('never writes slug, so a rename cannot change the public URL', async () => {
      await service.update(42, { title: 'Something Else', media } as never);

      const [, payload] = collectionRepository.updateById.mock.calls[0];
      expect(payload).not.toHaveProperty('slug');
    });

    it('excludes the row itself so re-saving an unchanged title is allowed', async () => {
      await service.update(42, { title: 'My Work', media } as never);

      expect(collectionRepository.titleExists).toHaveBeenCalledWith(
        'My Work',
        USER_ID,
        42,
      );
    });

    it('rejects renaming onto another item of the same user', async () => {
      collectionRepository.titleExists.mockResolvedValue(true);

      await expect(
        service.update(42, { title: 'Taken Title', media } as never),
      ).rejects.toBeInstanceOf(ApiException);

      expect(collectionRepository.updateById).not.toHaveBeenCalled();
    });
  });
});
