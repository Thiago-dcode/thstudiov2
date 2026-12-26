import 'reflect-metadata';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import {
  CACHE_KEY_ACTIVE_CATEGORIES,
  CACHE_KEY_ACTIVE_CATEGORIES_ADMIN,
} from '@repo/common-lib/constants/cache';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { CategoriesController } from '../categories.controller';
import { CategoriesService } from '../categories.service';
import { CreateCategoryRequest } from '../requests/create-category.request';
import { UpdateCategoryRequest } from '../requests/update-category.request';

const build = (options?: { isAdmin?: boolean; viewer?: { id: number; role_id?: number } | null }) => {
  const lines: any[] = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((line: unknown) => {
      try {
        lines.push(JSON.parse(String(line)));
      } catch {
        /* ignore non-JSON console lines */
      }
    });
  }

  const requestService = consoleRequestService();
  Object.defineProperty(requestService, 'language', {
    get: () => 'EN',
    configurable: true,
  });

  const categoryRepository = {
    findAll: vi.fn().mockResolvedValue([]),
    findAllActive: vi.fn().mockResolvedValue([]),
    findByIdsWithFlags: vi.fn().mockResolvedValue([]),
    slugExists: vi.fn().mockResolvedValue(false),
    create: vi.fn().mockResolvedValue({ id: 50, slug: 'a11studio' }),
    findById: vi.fn().mockResolvedValue({
      id: 50,
      name: 'A11STUDIO',
      slug: 'a11studio',
      thumbnail: null,
      is_internal_only: false,
    }),
    updateById: vi.fn().mockResolvedValue({ id: 50, slug: 'a11studio', is_internal_only: true }),
    findByIdAsBase: vi.fn().mockResolvedValue({
      id: 50,
      name: 'A11STUDIO',
      slug: 'a11studio',
      tags: [],
      parent_id: null,
      thumbnail: null,
      is_featured: false,
      is_active: true,
      is_internal_only: true,
      type: 'JOURNAL',
    }),
  };

  const categoryTranslationsService = {
    updateOrCreate: vi.fn().mockResolvedValue(undefined),
  };

  const helpers = {
    getAsset: vi.fn().mockImplementation(async (p: string) => `https://cdn.example.com/${p}`),
    cacheRemember: vi.fn().mockImplementation(async (_key: string, fn: () => Promise<unknown>) => fn()),
    deleteCached: vi.fn().mockResolvedValue(undefined),
    deleteManyCached: vi.fn().mockResolvedValue(undefined),
  };

  const publicViewer = {
    get: vi.fn().mockResolvedValue(options && 'viewer' in options ? options.viewer : null),
    isAdmin: vi.fn().mockReturnValue(options?.isAdmin ?? false),
  };

  const service = new CategoriesService(
    categoryRepository as never,
    categoryTranslationsService as never,
    helpers as never,
    requestService as never,
    publicViewer as never,
  );

  return {
    service,
    categoryRepository,
    categoryTranslationsService,
    helpers,
    publicViewer,
    lines,
  };
};

describe('CategoriesService (AC-4, AC-5, AC-6, AC-10)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('viewer-aware reads & split Redis cache keys (AC-4)', () => {
    it('AC-4: findAll passes includeInternalOnly: false for anonymous/non-admin callers and true for admins', async () => {
      const nonAdmin = build({ viewer: { id: 7 }, isAdmin: false });
      await nonAdmin.service.findAll({ type: 'JOURNAL', slugs: ['a11studio'] } as never);
      expect(nonAdmin.categoryRepository.findAll).toHaveBeenCalledWith(
        { type: 'JOURNAL', slugs: ['a11studio'] },
        { includeInternalOnly: false },
      );

      const admin = build({ viewer: { id: 1 }, isAdmin: true });
      await admin.service.findAll({ type: 'JOURNAL', slugs: ['a11studio'] } as never);
      expect(admin.categoryRepository.findAll).toHaveBeenCalledWith(
        { type: 'JOURNAL', slugs: ['a11studio'] },
        { includeInternalOnly: true },
      );
    });

    it('AC-4: findAllActiveForViewer uses distinct per-language Redis cache keys for public vs admin viewers', async () => {
      expect(CACHE_KEY_ACTIVE_CATEGORIES).not.toBe(CACHE_KEY_ACTIVE_CATEGORIES_ADMIN);

      const pub = build({ viewer: null, isAdmin: false });
      await pub.service.findAllActiveForViewer();
      expect(pub.helpers.cacheRemember).toHaveBeenCalledWith(
        CACHE_KEY_ACTIVE_CATEGORIES,
        expect.any(Function),
        expect.objectContaining({ append_language: true, ttl: expect.any(Number) }),
      );
      expect(pub.categoryRepository.findAllActive).toHaveBeenCalledWith({
        includeInternalOnly: false,
        localized: true,
      });

      const admin = build({ viewer: { id: 1 }, isAdmin: true });
      await admin.service.findAllActiveForViewer();
      expect(admin.helpers.cacheRemember).toHaveBeenCalledWith(
        CACHE_KEY_ACTIVE_CATEGORIES_ADMIN,
        expect.any(Function),
        expect.objectContaining({ append_language: true, ttl: expect.any(Number) }),
      );
      expect(admin.categoryRepository.findAllActive).toHaveBeenCalledWith({
        includeInternalOnly: true,
        localized: true,
      });
    });

    it('AC-4: internal findAllActive() defaults to the canonical public cache key without language suffix and excludes is_internal_only', async () => {
      const { service, helpers, categoryRepository } = build({ isAdmin: true });

      await service.findAllActive();

      expect(helpers.cacheRemember).toHaveBeenCalledWith(
        CACHE_KEY_ACTIVE_CATEGORIES,
        expect.any(Function),
        expect.objectContaining({ append_language: false }),
      );
      expect(categoryRepository.findAllActive).toHaveBeenCalledWith({
        includeInternalOnly: false,
        localized: false,
      });
    });

    it('AC-4: CategoriesController GET /categories/active delegates to findAllActiveForViewer()', async () => {
      const mockService = {
        findAllActiveForViewer: vi.fn().mockResolvedValue([]),
        findAll: vi.fn().mockResolvedValue([]),
      };
      const controller = new CategoriesController(mockService as never);

      await controller.findAllActive();
      expect(mockService.findAllActiveForViewer).toHaveBeenCalledTimes(1);
    });
  });

  describe('assertCategoriesAllowedForUser (AC-6, AC-10)', () => {
    it('AC-6/AC-10: rejects non-admin assigning is_internal_only category with 403 and emits warn log on categories channel with user_id and restricted_category_ids', async () => {
      const { service, categoryRepository, lines } = build({ isAdmin: false });
      categoryRepository.findByIdsWithFlags.mockResolvedValue([
        { id: 10, is_internal_only: false, type: 'JOURNAL' },
        { id: 99, is_internal_only: true, type: 'JOURNAL' },
      ]);

      await expect(
        service.assertCategoriesAllowedForUser(
          [10, 99],
          { id: 7, email: 'artist@example.com' } as never,
          { requireAllExist: true, allowedTypes: ['JOURNAL'] },
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);

      const warnLines = lines.filter((l) => l.channel === 'categories' && l.level === 'WARN');
      expect(warnLines).toHaveLength(1);
      expect(warnLines[0]).toMatchObject({
        level: 'WARN',
        channel: 'categories',
        operation: 'category-attach',
        message: 'Restricted category assignment rejected',
        extraInfo: {
          user_id: 7,
          restricted_category_ids: [99],
        },
      });
      const dumped = JSON.stringify(warnLines);
      expect(dumped).not.toContain('artist@example.com');
    });

    it('AC-6: allows ADMIN user to attach is_internal_only JOURNAL categories without logging a rejection', async () => {
      const { service, categoryRepository, lines } = build({ isAdmin: true });
      categoryRepository.findByIdsWithFlags.mockResolvedValue([
        { id: 99, is_internal_only: true, type: 'JOURNAL' },
      ]);

      await expect(
        service.assertCategoriesAllowedForUser([99], { id: 1 } as never, {
          requireAllExist: true,
          allowedTypes: ['JOURNAL'],
        }),
      ).resolves.toEqual([99]);

      expect(lines.filter((l) => l.channel === 'categories')).toHaveLength(0);
    });

    it('AC-6: rejects non-JOURNAL categories with 400 BadRequest when allowedTypes is ["JOURNAL"]', async () => {
      const { service, categoryRepository } = build({ isAdmin: true });
      categoryRepository.findByIdsWithFlags.mockResolvedValue([
        { id: 1, is_internal_only: false, type: 'DISCIPLINE' },
      ]);

      await expect(
        service.assertCategoriesAllowedForUser([1], { id: 1 } as never, {
          requireAllExist: true,
          allowedTypes: ['JOURNAL'],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('AC-6: rejects missing category IDs with 400 BadRequest when requireAllExist is true', async () => {
      const { service, categoryRepository } = build({ isAdmin: false });
      categoryRepository.findByIdsWithFlags.mockResolvedValue([
        { id: 10, is_internal_only: false, type: 'JOURNAL' },
      ]);

      await expect(
        service.assertCategoriesAllowedForUser([10, 999], { id: 7 } as never, {
          requireAllExist: true,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('admin create/update & cache invalidation (AC-4, AC-6)', () => {
    it('AC-4/AC-6: create persists is_internal_only and invalidates both public and admin active category cache keys', async () => {
      const { service, categoryRepository, helpers } = build({ isAdmin: true });

      await service.create({
        name: 'A11STUDIO',
        type: 'JOURNAL',
        is_internal_only: true,
        tags: ['a11studio'],
      } as never);

      expect(categoryRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'A11STUDIO',
          type: 'JOURNAL',
          is_internal_only: true,
        }),
      );
      expect(helpers.deleteManyCached).toHaveBeenCalledWith([
        CACHE_KEY_ACTIVE_CATEGORIES,
        CACHE_KEY_ACTIVE_CATEGORIES_ADMIN,
      ]);
      expect(helpers.deleteCached).toHaveBeenCalledWith(CACHE_KEY_ACTIVE_CATEGORIES, {
        appended_language: true,
      });
      expect(helpers.deleteCached).toHaveBeenCalledWith(CACHE_KEY_ACTIVE_CATEGORIES_ADMIN, {
        appended_language: true,
      });
    });

    it('AC-4/AC-6: update persists is_internal_only and invalidates both public and admin active category cache keys', async () => {
      const { service, categoryRepository, helpers } = build({ isAdmin: true });

      await service.update(50, { is_internal_only: true } as never);

      expect(categoryRepository.updateById).toHaveBeenCalledWith(50, {
        is_internal_only: true,
      });
      expect(helpers.deleteManyCached).toHaveBeenCalledWith([
        CACHE_KEY_ACTIVE_CATEGORIES,
        CACHE_KEY_ACTIVE_CATEGORIES_ADMIN,
      ]);
      expect(helpers.deleteCached).toHaveBeenCalledWith(CACHE_KEY_ACTIVE_CATEGORIES, {
        appended_language: true,
      });
      expect(helpers.deleteCached).toHaveBeenCalledWith(CACHE_KEY_ACTIVE_CATEGORIES_ADMIN, {
        appended_language: true,
      });
    });

    it('AC-6: CreateCategoryRequest and UpdateCategoryRequest transform optional is_internal_only boolean', async () => {
      const created = plainToInstance(CreateCategoryRequest, {
        type: 'JOURNAL',
        is_internal_only: 'true',
      });
      expect(await validate(created, { skipMissingProperties: true })).toHaveLength(0);
      expect(created.is_internal_only).toBe(true);

      const updated = plainToInstance(UpdateCategoryRequest, {
        is_internal_only: 'false',
      });
      expect(await validate(updated)).toHaveLength(0);
      expect(updated.is_internal_only).toBe(false);
    });
  });
});
