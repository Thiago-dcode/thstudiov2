import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { FullJournal, JournalListItem, TiptapContent } from '@repo/common-lib/types/journal';
import { DbUniqueViolationException } from '@repo/database/exceptions';
import { MediaModerationException } from 'src/common/exceptions/media-moderation-exception';
import { consoleRequestService } from 'src/common/testing/console-logger';
import { JournalsService } from '../journals.service';

const SAMPLE_CONTENT: TiptapContent = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [{ type: 'text', text: 'Secret draft body content that must never be logged' }],
    },
  ],
};

const SECRET_BODY_TEXT = 'Secret draft body content that must never be logged';
const SECRET_TITLE = 'Super Secret Draft Title';

const makeFullJournal = (overrides: Partial<FullJournal> = {}): FullJournal => ({
  id: 101,
  user_id: 7,
  title: 'Studio Notes',
  slug: 'studio-notes',
  content: SAMPLE_CONTENT,
  cover_image: 'https://cdn.example.com/journals/cover.jpg',
  is_official: false,
  is_active: false,
  published_at: null,
  seo_title: 'Studio Notes SEO',
  seo_description: 'Behind the scenes in the studio',
  created_at: new Date('2026-12-14T10:00:00.000Z'),
  updated_at: new Date('2026-12-14T10:00:00.000Z'),
  author: { id: 7, username: 'artist7', name: 'Artist Seven', surname: null, avatar: null, profession: null },
  categories: [{ id: 1, name: 'Process', slug: 'process' }],
  ...overrides,
});

const makeListItem = (overrides: Partial<JournalListItem> = {}): JournalListItem => {
  const { content: _content, ...rest } = makeFullJournal();
  return { ...rest, excerpt: '', ...overrides };
};

const build = (options?: {
  user?: { id: number; public_id?: string; role_id?: number; email?: string } | null;
  language?: string | null;
  isAdmin?: boolean;
  viewer?: { id: number; role_id?: number } | null;
  canSeeHidden?: boolean;
}) => {
  const lines: any[] = [];
  for (const method of ['log', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((line: unknown) => {
      try {
        lines.push(JSON.parse(String(line)));
      } catch {
        /* non-JSON console line */
      }
    });
  }

  const requestService = consoleRequestService();
  const sessionUser =
    options && 'user' in options ? options.user : { id: 7, email: 'artist@example.com' };
  Object.defineProperty(requestService, 'user', {
    get: () => sessionUser,
    configurable: true,
  });
  Object.defineProperty(requestService, 'language', {
    get: () => (options && 'language' in options ? options.language : 'EN'),
    configurable: true,
  });
  let storedPagination: unknown = null;
  Object.defineProperty(requestService, 'pagination', {
    get: () => storedPagination,
    set: (val) => {
      storedPagination = val;
    },
    configurable: true,
  });

  const journalsRepository = {
    slugExists: vi.fn().mockResolvedValue(false),
    createJournal: vi.fn().mockImplementation(async (data) => ({
      id: 101,
      ...data,
      created_at: new Date('2026-12-14T10:00:00.000Z'),
      updated_at: new Date('2026-12-14T10:00:00.000Z'),
    })),
    syncCategories: vi.fn().mockResolvedValue(undefined),
    findFullById: vi.fn().mockResolvedValue(makeFullJournal()),
    findById: vi.fn().mockResolvedValue({
      id: 101,
      user_id: 7,
      title: 'Studio Notes',
      slug: 'studio-notes',
      content: SAMPLE_CONTENT,
      cover_image: 'https://cdn.example.com/journals/cover.jpg',
      is_official: false,
      is_active: false,
      published_at: null,
      seo_title: null,
      seo_description: null,
    }),
    updateForOwner: vi.fn().mockResolvedValue({
      id: 101,
      user_id: 7,
      slug: 'studio-notes',
    }),
    deleteByIdForOwner: vi.fn().mockResolvedValue(true),
    findPage: vi.fn().mockResolvedValue({
      rows: [makeListItem({ is_official: true, is_active: true })],
      pagination: { current_page: 1, last_page: 1, per_page: 10, total: 1 },
    }),
    findPublicBySlug: vi.fn().mockResolvedValue(makeFullJournal({ is_official: true, is_active: true })),
    findByUsernameAndSlug: vi.fn().mockResolvedValue(makeFullJournal({ is_official: false, is_active: true })),
    findByOwnerAndSlug: vi.fn().mockResolvedValue(makeFullJournal({ is_official: false, is_active: false })),
    getNeighbours: vi.fn().mockResolvedValue({ prev: null, next: null }),
    getOfficialNeighbours: vi.fn().mockResolvedValue({ prev: null, next: null }),
  };

  const userRepository = {
    findByUsernameCompact: vi.fn().mockResolvedValue({ id: 7, username: 'artist7' }),
  };

  const publicViewer = {
    isAdmin: vi.fn().mockReturnValue(options?.isAdmin ?? false),
    get: vi.fn().mockResolvedValue(options && 'viewer' in options ? options.viewer : null),
    canSeeHidden: vi.fn().mockResolvedValue(options?.canSeeHidden ?? false),
  };

  const helpers = {
    setAsset: vi.fn().mockImplementation(async ({ path }: { path: string }) => path),
    getAsset: vi.fn().mockImplementation(async (path: string) => `https://cdn.example.com/${path}`),
    deleteAsset: vi.fn().mockResolvedValue(undefined),
  };

  const aiModerationService = {
    moderateContent: vi.fn().mockResolvedValue({
      moderation: { is_allowed: true, reason: null },
    }),
  };

  const categoriesService = {
    assertCategoriesAllowedForUser: vi
      .fn()
      .mockImplementation(async (ids: number[]) => [...new Set(ids)]),
  };

  const service = new JournalsService(
    journalsRepository as never,
    userRepository as never,
    requestService as never,
    publicViewer as never,
    helpers as never,
    aiModerationService as never,
    categoriesService as never,
    {
      canonicalizeContent: vi.fn(async (_id: unknown, _userId: unknown, content: unknown) => content),
      resolveContent: vi.fn(async (_id: unknown, content: unknown) => ({ content, dropped: 0 })),
      findByJournal: vi.fn().mockResolvedValue([]),
      deleteUnreferenced: vi.fn().mockResolvedValue({ removed: 0, failures: [] }),
      removeAll: vi.fn().mockResolvedValue({ removed: 0, failures: [] }),
    } as never,
  );

  const journalLines = () => lines.filter((l) => l.channel === 'journals');

  return {
    service,
    journalsRepository,
    userRepository,
    requestService,
    publicViewer,
    helpers,
    aiModerationService,
    categoriesService,
    lines,
    journalLines,
  };
};

describe('JournalsService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('create (AC-2)', () => {
    it('AC-2: creates a journal owned by the session user with auto-generated slug, JSONB content, cover_image, SEO fields, and categories', async () => {
      const { service, journalsRepository } = build({ user: { id: 7 } });

      const result = await service.create({
        title: 'Studio Notes',
        content: SAMPLE_CONTENT,
        cover_image: 'https://cdn.example.com/journals/cover.jpg',
        seo_title: 'Studio Notes SEO',
        seo_description: 'Behind the scenes',
        category_ids: [1, 2],
      });

      expect(journalsRepository.slugExists).toHaveBeenCalledWith('studio-notes', {
        isOfficial: false,
        userId: 7,
      });
      expect(journalsRepository.createJournal).toHaveBeenCalledWith(
        expect.objectContaining({
          user_id: 7,
          title: 'Studio Notes',
          slug: 'studio-notes',
          content: SAMPLE_CONTENT,
          cover_image: 'https://cdn.example.com/journals/cover.jpg',
          is_official: false,
          is_active: false,
          published_at: null,
          seo_title: 'Studio Notes SEO',
          seo_description: 'Behind the scenes',
        }),
      );
      expect(journalsRepository.syncCategories).toHaveBeenCalledWith(101, [1, 2]);
      expect(result.id).toBe(101);
    });

    it('AC-2: defaults cover_image to null when omitted on create', async () => {
      const { service, journalsRepository } = build();

      await service.create({
        title: 'No Cover Post',
        content: SAMPLE_CONTENT,
        category_ids: [],
      });

      expect(journalsRepository.createJournal).toHaveBeenCalledWith(
        expect.objectContaining({
          cover_image: null,
        }),
      );
    });

    it('AC-2: appends numeric suffix when slug already exists and falls back to "journal" for non-Latin titles', async () => {
      const { service, journalsRepository } = build();
      journalsRepository.slugExists.mockImplementation(
        async (candidate: string) => candidate === 'studio-notes',
      );

      await service.create({ title: 'Studio Notes', content: SAMPLE_CONTENT, category_ids: [] });
      expect(journalsRepository.createJournal).toHaveBeenCalledWith(
        expect.objectContaining({ slug: 'studio-notes-2' }),
      );

      journalsRepository.slugExists.mockResolvedValue(false);
      journalsRepository.createJournal.mockClear();

      await service.create({ title: 'Привет', content: SAMPLE_CONTENT, category_ids: [] });
      expect(journalsRepository.createJournal).toHaveBeenCalledWith(
        expect.objectContaining({ slug: 'journal' }),
      );
    });

    it('AC-2: retries slug allocation on DbUniqueViolationException race during insert', async () => {
      const { service, journalsRepository } = build();
      let existsCalls = 0;
      journalsRepository.slugExists.mockImplementation(async (candidate: string) => {
        existsCalls += 1;
        // First allocation thinks studio-notes is free; after race it is taken
        return existsCalls > 1 && candidate === 'studio-notes';
      });
      journalsRepository.createJournal
        .mockRejectedValueOnce(new DbUniqueViolationException('duplicate key'))
        .mockResolvedValueOnce({ id: 102, slug: 'studio-notes-2' });

      await service.create({ title: 'Studio Notes', content: SAMPLE_CONTENT, category_ids: [] });

      expect(journalsRepository.createJournal).toHaveBeenCalledTimes(2);
      expect(journalsRepository.createJournal).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ slug: 'studio-notes-2' }),
      );
    });

    it('AC-2: sets published_at when created with is_active = true', async () => {
      const { service, journalsRepository } = build();

      await service.create({
        title: 'Published Post',
        content: SAMPLE_CONTENT,
        category_ids: [],
        is_active: true,
      });

      const payload = journalsRepository.createJournal.mock.calls[0][0];
      expect(payload.is_active).toBe(true);
      expect(payload.published_at).toBeInstanceOf(Date);
    });

    it('AC-2: rejects non-admin caller setting is_official = true with 403 Forbidden', async () => {
      const { service, journalsRepository } = build({ isAdmin: false });

      await expect(
        service.create({
          title: 'Official Announcement',
          content: SAMPLE_CONTENT,
          category_ids: [],
          is_official: true,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(journalsRepository.createJournal).not.toHaveBeenCalled();
    });

    it('AC-2: allows admin caller to create an official journal with official slug scope', async () => {
      const { service, journalsRepository } = build({ user: { id: 1 }, isAdmin: true });

      await service.create({
        title: 'Platform Update',
        content: SAMPLE_CONTENT,
        category_ids: [],
        is_official: true,
      });

      expect(journalsRepository.slugExists).toHaveBeenCalledWith('platform-update', {
        isOfficial: true,
        userId: 1,
      });
      expect(journalsRepository.createJournal).toHaveBeenCalledWith(
        expect.objectContaining({ is_official: true }),
      );
    });

    it('AC-2: rejects non-existent category_ids with 400 BadRequest before inserting', async () => {
      const { service, journalsRepository, categoriesService } = build();
      categoriesService.assertCategoriesAllowedForUser.mockRejectedValueOnce(
        new BadRequestException('One or more category_ids do not exist.'),
      );

      await expect(
        service.create({
          title: 'Post',
          content: SAMPLE_CONTENT,
          category_ids: [1, 999],
        }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(categoriesService.assertCategoriesAllowedForUser).toHaveBeenCalledWith(
        [1, 999],
        expect.objectContaining({ id: 7 }),
        { requireAllExist: true, allowedTypes: ['JOURNAL'] },
      );
      expect(journalsRepository.createJournal).not.toHaveBeenCalled();
    });

    it('AC-2: rejects unauthenticated create with 401 Unauthorized', async () => {
      const { service } = build({ user: null });

      await expect(
        service.create({ title: 'Post', content: SAMPLE_CONTENT, category_ids: [] }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('findAllPublic (AC-3)', () => {
    it('AC-3: returns paginated active official journals from visible accounts using request language', async () => {
      const { service, journalsRepository, requestService } = build({ language: 'ES' });

      const rows = await service.findAllPublic({
        page: 2,
        per_page: 12,
        category_id: 5,
        is_official: false, // must be ignored; public /journals is official-only
      } as never);

      expect(journalsRepository.findPage).toHaveBeenCalledWith({
        lang: 'ES',
        isOfficial: true,
        includeInactive: false,
        visibleAccountsOnly: true,
        categoryId: 5,
        pagination: { paginated: true, page: 2, per_page: 12 },
      });
      expect(requestService.pagination).toEqual({
        current_page: 1,
        last_page: 1,
        per_page: 10,
        total: 1,
      });
      expect(rows).toHaveLength(1);
    });
  });

  describe('findPublicBySlug (AC-4)', () => {
    it('AC-4: returns an active internal journal for anonymous visitors', async () => {
      const { service, journalsRepository } = build({ viewer: null, language: 'EN' });

      const result = await service.findPublicBySlug('studio-notes');

      expect(journalsRepository.findPublicBySlug).toHaveBeenCalledWith('studio-notes', 'EN', {
        includeInactive: false,
      });
      expect(result.slug).toBe('studio-notes');
    });

    it('AC-4: throws 404 when journal is missing or owned by a hidden account', async () => {
      const { service, journalsRepository } = build({ viewer: null });
      journalsRepository.findPublicBySlug.mockResolvedValue(null);

      await expect(service.findPublicBySlug('missing-slug')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('AC-4: throws 404 when journal is inactive and viewer is neither owner nor admin', async () => {
      const { service, journalsRepository } = build({
        viewer: { id: 99 },
        isAdmin: false,
      });
      journalsRepository.findPublicBySlug.mockResolvedValue(
        makeFullJournal({ user_id: 7, is_official: true, is_active: false }),
      );

      await expect(service.findPublicBySlug('draft-official')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('AC-4: allows owner or admin to view an inactive official journal', async () => {
      const ownerCtx = build({ viewer: { id: 7 }, isAdmin: false });
      ownerCtx.journalsRepository.findPublicBySlug.mockResolvedValue(
        makeFullJournal({ user_id: 7, is_official: true, is_active: false }),
      );
      await expect(ownerCtx.service.findPublicBySlug('draft-official')).resolves.toMatchObject({
        is_active: false,
      });

      const adminCtx = build({ viewer: { id: 1 }, isAdmin: true });
      adminCtx.journalsRepository.findPublicBySlug.mockResolvedValue(
        makeFullJournal({ user_id: 7, is_official: true, is_active: false }),
      );
      await expect(adminCtx.service.findPublicBySlug('draft-official')).resolves.toMatchObject({
        is_active: false,
      });
    });
  });

  describe('user-scoped reads (AC-5)', () => {
    it('AC-5: findAllByUsername returns 404 when artist does not exist', async () => {
      const { service, userRepository } = build();
      userRepository.findByUsernameCompact.mockResolvedValue(null);

      await expect(service.findAllByUsername('ghost', {} as never)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('AC-5: findAllByUsername hides drafts from public visitors and shows drafts to owner/admin', async () => {
      const pub = build({ canSeeHidden: false, language: 'FR' });
      await pub.service.findAllByUsername('artist7', { page: 1, per_page: 10 } as never);
      expect(pub.journalsRepository.findPage).toHaveBeenCalledWith(
        expect.objectContaining({
          lang: 'FR',
          isOfficial: false,
          userId: 7,
          includeInactive: false,
        }),
      );

      const owner = build({ canSeeHidden: true, language: 'FR' });
      await owner.service.findAllByUsername('artist7', { page: 1, per_page: 10 } as never);
      expect(owner.journalsRepository.findPage).toHaveBeenCalledWith(
        expect.objectContaining({
          isOfficial: false,
          userId: 7,
          includeInactive: true,
        }),
      );
    });

    it('AC-5: findAllByUsername passes includeInactive: false when is_active: true even when canSeeHidden is true', async () => {
      const owner = build({ canSeeHidden: true, language: 'EN' });
      await owner.service.findAllByUsername('artist7', {
        page: 1,
        per_page: 4,
        is_active: true,
      } as never);
      expect(owner.journalsRepository.findPage).toHaveBeenCalledWith(
        expect.objectContaining({
          isOfficial: false,
          userId: 7,
          includeInactive: false,
        }),
      );
    });

    it('AC-5: findByUsernameAndSlug enforces canSeeHidden for drafts and returns 404 when missing', async () => {
      const pub = build({ canSeeHidden: false });
      await pub.service.findByUsernameAndSlug('artist7', 'studio-notes');
      expect(pub.journalsRepository.findByUsernameAndSlug).toHaveBeenCalledWith(
        'artist7',
        'studio-notes',
        'EN',
        { includeInactive: false },
      );

      const owner = build({ canSeeHidden: true });
      await owner.service.findByUsernameAndSlug('artist7', 'draft-note');
      expect(owner.journalsRepository.findByUsernameAndSlug).toHaveBeenCalledWith(
        'artist7',
        'draft-note',
        'EN',
        { includeInactive: true },
      );

      pub.journalsRepository.findByUsernameAndSlug.mockResolvedValue(null);
      await expect(pub.service.findByUsernameAndSlug('artist7', 'missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('update (AC-6)', () => {
    it('AC-6: updates allowed fields for owner, keeps slug frozen, and syncs categories', async () => {
      const { service, journalsRepository } = build({ user: { id: 7 } });

      await service.update(101, {
        title: 'Renamed Title',
        content: SAMPLE_CONTENT,
        cover_image: 'https://cdn.example.com/journals/new-cover.jpg',
        seo_title: 'New SEO',
        seo_description: 'New Desc',
        category_ids: [3, 4],
        is_active: true,
      });

      const [, , payload] = journalsRepository.updateForOwner.mock.calls[0];
      expect(payload).toMatchObject({
        title: 'Renamed Title',
        content: SAMPLE_CONTENT,
        cover_image: 'https://cdn.example.com/journals/new-cover.jpg',
        seo_title: 'New SEO',
        seo_description: 'New Desc',
        is_active: true,
      });
      expect(payload.published_at).toBeInstanceOf(Date);
      expect(payload).not.toHaveProperty('slug');
      expect(journalsRepository.syncCategories).toHaveBeenCalledWith(101, [3, 4]);
    });

    it('AC-6: clears cover_image when null is explicitly passed and preserves it when omitted', async () => {
      const { service, journalsRepository } = build({ user: { id: 7 } });

      await service.update(101, { cover_image: null });
      expect(journalsRepository.updateForOwner).toHaveBeenCalledWith(101, 7, { cover_image: null });

      journalsRepository.updateForOwner.mockClear();
      await service.update(101, { title: 'Only Title Changed' });
      const [, , payload] = journalsRepository.updateForOwner.mock.calls[0];
      expect(payload).not.toHaveProperty('cover_image');
    });

    it('AC-6: preserves existing published_at when already published', async () => {
      const { service, journalsRepository } = build({ user: { id: 7 } });
      journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        is_official: false,
        is_active: true,
        published_at: new Date('2026-12-01T00:00:00.000Z'),
      });

      await service.update(101, { is_active: true });
      const [, , payload] = journalsRepository.updateForOwner.mock.calls[0];
      expect(payload).not.toHaveProperty('published_at');
    });

    it('AC-6: returns 404 for missing journal or journal owned by another user', async () => {
      const { service, journalsRepository } = build({ user: { id: 7 } });

      journalsRepository.findById.mockResolvedValue(null);
      await expect(service.update(999, { title: 'X' })).rejects.toBeInstanceOf(NotFoundException);

      journalsRepository.findById.mockResolvedValue({ id: 101, user_id: 88, is_official: false });
      await expect(service.update(101, { title: 'X' })).rejects.toBeInstanceOf(NotFoundException);
      expect(journalsRepository.updateForOwner).not.toHaveBeenCalled();
    });

    it('AC-6: rejects non-admin toggling is_official with 403 Forbidden and maps slug collision to 409 Conflict', async () => {
      const nonAdmin = build({ user: { id: 7 }, isAdmin: false });
      await expect(nonAdmin.service.update(101, { is_official: true })).rejects.toBeInstanceOf(
        ForbiddenException,
      );

      const admin = build({ user: { id: 7 }, isAdmin: true });
      admin.journalsRepository.updateForOwner.mockRejectedValue(
        new DbUniqueViolationException('uq_journals_official_slug'),
      );
      await expect(admin.service.update(101, { is_official: true })).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('delete (AC-7)', () => {
    it('AC-7: deletes owned journal and returns { deleted: true }', async () => {
      const { service, journalsRepository } = build({ user: { id: 7 } });

      await expect(service.delete(101)).resolves.toEqual({ deleted: true });
      expect(journalsRepository.deleteByIdForOwner).toHaveBeenCalledWith(101, 7);
    });

    it('AC-7: returns 404 when journal is missing or owned by another user', async () => {
      const { service, journalsRepository } = build({ user: { id: 7 } });
      journalsRepository.deleteByIdForOwner.mockResolvedValue(false);

      await expect(service.delete(101)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('logging (AC-8)', () => {
    it('AC-8: journal-create logs info + success with user_id, journal_id, slug, is_official, category_count and never logs content/title/secrets', async () => {
      const { service, journalLines } = build({ user: { id: 7, email: 'secret@example.com' } });

      await service.create({
        title: SECRET_TITLE,
        content: SAMPLE_CONTENT,
        category_ids: [1, 2],
      });

      const found = journalLines();
      expect(found).toHaveLength(2);
      expect(found[0]).toMatchObject({
        level: 'INFO',
        message: 'Journal create started',
        channel: 'journals',
        operation: 'journal-create',
        extraInfo: { user_id: 7, is_official: false },
      });
      expect(found[1]).toMatchObject({
        level: 'SUCCESS',
        message: 'Journal created',
        channel: 'journals',
        operation: 'journal-create',
        extraInfo: {
          user_id: 7,
          journal_id: 101,
          slug: 'super-secret-draft-title',
          is_official: false,
          category_count: 2,
        },
      });

      const dumped = JSON.stringify(found);
      expect(dumped).not.toContain(SECRET_BODY_TEXT);
      expect(dumped).not.toContain(SECRET_TITLE);
      expect(dumped).not.toContain('secret@example.com');
    });

    it('AC-8: journal-create logs error with step, user_id, error_name on unexpected DB failure, without duplicating 4xx HttpExceptions', async () => {
      const { service, journalsRepository, journalLines } = build({ user: { id: 7 } });
      journalsRepository.createJournal.mockRejectedValue(
        new TypeError('db error containing secret@example.com'),
      );

      await expect(
        service.create({ title: SECRET_TITLE, content: SAMPLE_CONTENT, category_ids: [] }),
      ).rejects.toThrow(TypeError);

      const errorLines = journalLines().filter((l) => l.level === 'ERROR');
      expect(errorLines).toHaveLength(1);
      expect(errorLines[0]).toMatchObject({
        level: 'ERROR',
        message: 'Journal create failed',
        channel: 'journals',
        operation: 'journal-create',
        extraInfo: { step: 'insert', user_id: 7, error_name: 'TypeError' },
      });
      const dumped = JSON.stringify(errorLines);
      expect(dumped).not.toContain('secret@example.com');
      expect(dumped).not.toContain(SECRET_BODY_TEXT);

      // 4xx rejection should NOT emit an error log
      const forbiddenCtx = build({ user: { id: 7 }, isAdmin: false });
      await expect(
        forbiddenCtx.service.create({ title: 'X', content: SAMPLE_CONTENT, category_ids: [], is_official: true }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(forbiddenCtx.journalLines().filter((l) => l.level === 'ERROR')).toHaveLength(0);
    });

    it('AC-8: journal-update logs info + success, and logs error with step/user_id/journal_id/error_name on DB failure', async () => {
      const ok = build({ user: { id: 7 } });
      await ok.service.update(101, { title: SECRET_TITLE, content: SAMPLE_CONTENT });

      const okLines = ok.journalLines();
      expect(okLines).toHaveLength(2);
      expect(okLines[0]).toMatchObject({
        level: 'INFO',
        message: 'Journal update started',
        channel: 'journals',
        operation: 'journal-update',
        extraInfo: { user_id: 7, journal_id: 101 },
      });
      expect(okLines[1]).toMatchObject({
        level: 'SUCCESS',
        message: 'Journal updated',
        channel: 'journals',
        operation: 'journal-update',
        extraInfo: { user_id: 7, journal_id: 101, category_count: 1 },
      });
      expect(JSON.stringify(okLines)).not.toContain(SECRET_BODY_TEXT);
      expect(JSON.stringify(okLines)).not.toContain(SECRET_TITLE);

      const fail = build({ user: { id: 7 } });
      fail.journalsRepository.syncCategories.mockRejectedValue(new RangeError('boom secret'));
      await expect(fail.service.update(101, { category_ids: [1] })).rejects.toThrow(RangeError);

      const errLines = fail.journalLines().filter((l) => l.level === 'ERROR');
      expect(errLines).toHaveLength(1);
      expect(errLines[0]).toMatchObject({
        level: 'ERROR',
        message: 'Journal update failed',
        channel: 'journals',
        operation: 'journal-update',
        extraInfo: { step: 'categories', user_id: 7, journal_id: 101, error_name: 'RangeError' },
      });
      expect(JSON.stringify(errLines)).not.toContain('boom secret');
    });

    it('AC-8: journal-delete logs info + success, and logs error with step/user_id/journal_id/error_name on DB failure', async () => {
      const ok = build({ user: { id: 7 } });
      await ok.service.delete(101);

      const okLines = ok.journalLines();
      expect(okLines).toHaveLength(2);
      expect(okLines[0]).toMatchObject({
        level: 'INFO',
        message: 'Journal delete started',
        channel: 'journals',
        operation: 'journal-delete',
        extraInfo: { user_id: 7, journal_id: 101 },
      });
      expect(okLines[1]).toMatchObject({
        level: 'SUCCESS',
        message: 'Journal deleted',
        channel: 'journals',
        operation: 'journal-delete',
        extraInfo: { user_id: 7, journal_id: 101 },
      });

      const fail = build({ user: { id: 7 } });
      fail.journalsRepository.deleteByIdForOwner.mockRejectedValue(new Error('conn reset'));
      await expect(fail.service.delete(101)).rejects.toThrow('conn reset');

      const errLines = fail.journalLines().filter((l) => l.level === 'ERROR');
      expect(errLines).toHaveLength(1);
      expect(errLines[0]).toMatchObject({
        level: 'ERROR',
        message: 'Journal delete failed',
        channel: 'journals',
        operation: 'journal-delete',
        extraInfo: { step: 'delete', user_id: 7, journal_id: 101, error_name: 'Error' },
      });
    });
  });

  describe('owner-scoped reads (AC-2, AC-5)', () => {
    it('AC-2: findAllForOwner returns all journals for session user (internal + non-internal, active + drafts) and resolves stored cover_image keys', async () => {
      const { service, journalsRepository, requestService, helpers } = build({
        user: { id: 7 },
        language: 'PT',
      });
      journalsRepository.findPage.mockResolvedValue({
        rows: [
          makeListItem({
            id: 1,
            is_official: false,
            is_active: false,
            cover_image: 'users/pub-7/journals/a/a-cover-1.webp',
          }),
          makeListItem({
            id: 2,
            is_official: true,
            is_active: true,
            cover_image: 'https://external.example.com/keep.jpg',
          }),
          makeListItem({ id: 3, is_official: false, is_active: true, cover_image: null }),
        ],
        pagination: { current_page: 1, last_page: 1, per_page: 20, total: 3 },
      });

      const rows = await service.findAllForOwner({ page: 1, per_page: 20 } as never);

      expect(journalsRepository.findPage).toHaveBeenCalledWith({
        lang: 'PT',
        isOfficial: undefined,
        userId: 7,
        includeInactive: true,
        visibleAccountsOnly: false,
        categoryId: undefined,
        pagination: { paginated: true, page: 1, per_page: 20 },
      });
      expect(requestService.pagination).toEqual({
        current_page: 1,
        last_page: 1,
        per_page: 20,
        total: 3,
      });
      expect(helpers.getAsset).toHaveBeenCalledTimes(1);
      expect(helpers.getAsset).toHaveBeenCalledWith('users/pub-7/journals/a/a-cover-1.webp');
      expect(rows[0].cover_image).toBe('https://cdn.example.com/users/pub-7/journals/a/a-cover-1.webp');
      expect(rows[1].cover_image).toBe('https://external.example.com/keep.jpg');
      expect(rows[2].cover_image).toBeNull();
    });

    it('AC-2: findAllForOwner forwards optional is_official and category_id filters and rejects unauthenticated callers with 401', async () => {
      const { service, journalsRepository } = build({ user: { id: 7 } });
      await service.findAllForOwner({ page: 1, per_page: 10, is_official: true, category_id: 4 } as never);
      expect(journalsRepository.findPage).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 7,
          isOfficial: true,
          categoryId: 4,
          includeInactive: true,
        }),
      );

      const unauth = build({ user: null });
      await expect(unauth.service.findAllForOwner({} as never)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('AC-5: findOneForOwner returns owned journal (draft/official), supports optional is_official disambiguator, resolves cover_image, and throws 404/401 appropriately', async () => {
      const { service, journalsRepository, helpers } = build({ user: { id: 7 }, language: 'ES' });
      journalsRepository.findByOwnerAndSlug.mockResolvedValue(
        makeFullJournal({
          id: 55,
          slug: 'studio-draft',
          is_official: true,
          is_active: false,
          cover_image: 'users/pub-7/journals/studio-draft/studio-draft-cover-1.webp',
        }),
      );

      const result = await service.findOneForOwner('studio-draft', { is_official: true });
      expect(journalsRepository.findByOwnerAndSlug).toHaveBeenCalledWith(7, 'studio-draft', 'ES', {
        isOfficial: true,
      });
      expect(helpers.getAsset).toHaveBeenCalledWith(
        'users/pub-7/journals/studio-draft/studio-draft-cover-1.webp',
      );
      expect(result.cover_image).toBe(
        'https://cdn.example.com/users/pub-7/journals/studio-draft/studio-draft-cover-1.webp',
      );

      // Omitted query passes isOfficial: undefined
      await service.findOneForOwner('studio-draft');
      expect(journalsRepository.findByOwnerAndSlug).toHaveBeenLastCalledWith(
        7,
        'studio-draft',
        'ES',
        { isOfficial: undefined },
      );

      // Missing returns 404
      journalsRepository.findByOwnerAndSlug.mockResolvedValue(null);
      await expect(service.findOneForOwner('missing-slug')).rejects.toBeInstanceOf(
        NotFoundException,
      );

      // Unauthenticated returns 401
      const unauth = build({ user: null });
      await expect(unauth.service.findOneForOwner('studio-draft')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });
  });

  describe('cover_image S3 upload, moderation, resolution & cleanup (AC-4, AC-5, AC-7)', () => {
    const makeImageFile = (overrides: Partial<Express.Multer.File> = {}): Express.Multer.File =>
      ({
        fieldname: 'cover_image',
        originalname: 'cover.png',
        encoding: '7bit',
        mimetype: 'image/png',
        buffer: Buffer.from('fake-png-bytes'),
        size: 14,
        ...overrides,
      }) as Express.Multer.File;

    it('AC-4: create uploads cover_image via Helpers.setAsset, moderates with traceCarrier(), persists S3 key, and returns resolved URL', async () => {
      const { service, journalsRepository, helpers, aiModerationService, requestService } = build({
        user: { id: 7, public_id: 'pub-7' },
      });
      const traceSpy = vi.spyOn(requestService, 'traceCarrier');
      const file = makeImageFile();

      journalsRepository.findFullById.mockImplementation(async () => {
        const createdArg = journalsRepository.createJournal.mock.calls[0][0];
        return makeFullJournal({ cover_image: createdArg.cover_image });
      });

      const result = await service.create({ title: 'Studio Notes', content: SAMPLE_CONTENT, category_ids: [] }, file);

      expect(helpers.setAsset).toHaveBeenCalledTimes(1);
      const setAssetArg = helpers.setAsset.mock.calls[0][0];
      expect(setAssetArg.asset).toBe(file);
      expect(setAssetArg.targetSizeMb).toBe(0.5);
      expect(setAssetArg.targetQuality).toBe(85);
      expect(setAssetArg.path).toMatch(
        /^users\/pub-7\/journals\/studio-notes\/studio-notes-cover-.*\.webp$/,
      );

      expect(traceSpy).toHaveBeenCalledTimes(1);
      expect(aiModerationService.moderateContent).toHaveBeenCalledWith(
        `https://cdn.example.com/${setAssetArg.path}`,
        { user_id: 7, moderated_for: 'journal_cover_studio-notes' },
        traceSpy.mock.results[0].value,
      );

      expect(journalsRepository.createJournal).toHaveBeenCalledWith(
        expect.objectContaining({ cover_image: setAssetArg.path }),
      );
      expect(result.cover_image).toBe(`https://cdn.example.com/${setAssetArg.path}`);
    });

    it('AC-4: create rejects non-image cover_image MIME type with 400 BadRequest before S3 upload or DB write', async () => {
      const { service, journalsRepository, helpers } = build({ user: { id: 7, public_id: 'pub-7' } });
      const pdfFile = makeImageFile({ mimetype: 'application/pdf', originalname: 'doc.pdf' });

      await expect(
        service.create({ title: 'Studio Notes', content: SAMPLE_CONTENT, category_ids: [] }, pdfFile),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(helpers.setAsset).not.toHaveBeenCalled();
      expect(journalsRepository.createJournal).not.toHaveBeenCalled();
    });

    it('AC-4: create deletes uploaded cover_image and throws MediaModerationException when AI moderation rejects it', async () => {
      const { service, journalsRepository, helpers, aiModerationService, journalLines } = build({
        user: { id: 7, public_id: 'pub-7' },
      });
      aiModerationService.moderateContent.mockResolvedValue({
        moderation: { is_allowed: false, reason: 'NSFW content' },
      });

      await expect(
        service.create({ title: 'Studio Notes', content: SAMPLE_CONTENT, category_ids: [] }, makeImageFile()),
      ).rejects.toBeInstanceOf(MediaModerationException);

      const uploadedPath = helpers.setAsset.mock.calls[0][0].path;
      expect(helpers.deleteAsset).toHaveBeenCalledWith(uploadedPath);
      expect(journalsRepository.createJournal).not.toHaveBeenCalled();
      expect(journalLines().filter((l) => l.level === 'ERROR')).toHaveLength(0);
    });

    it('AC-4: create cleans up uploaded cover_image when DB insert fails and logs step error', async () => {
      const { service, journalsRepository, helpers, journalLines } = build({
        user: { id: 7, public_id: 'pub-7' },
      });
      journalsRepository.createJournal.mockRejectedValue(new Error('insert failed'));

      await expect(
        service.create({ title: 'Studio Notes', content: SAMPLE_CONTENT, category_ids: [] }, makeImageFile()),
      ).rejects.toThrow('insert failed');

      const uploadedPath = helpers.setAsset.mock.calls[0][0].path;
      expect(helpers.deleteAsset).toHaveBeenCalledWith(uploadedPath);
      const errLines = journalLines().filter((l) => l.level === 'ERROR');
      expect(errLines).toHaveLength(1);
      expect(errLines[0]).toMatchObject({
        operation: 'journal-create',
        extraInfo: { step: 'insert', user_id: 7, error_name: 'Error' },
      });
    });

    it('AC-4: create logs step "cover_image" error when Helpers.setAsset throws unexpectedly', async () => {
      const { service, helpers, journalLines } = build({ user: { id: 7, public_id: 'pub-7' } });
      helpers.setAsset.mockRejectedValue(new Error('S3 timeout secret@example.com'));

      await expect(
        service.create({ title: SECRET_TITLE, content: SAMPLE_CONTENT, category_ids: [] }, makeImageFile()),
      ).rejects.toThrow('S3 timeout');

      const errLines = journalLines().filter((l) => l.level === 'ERROR');
      expect(errLines).toHaveLength(1);
      expect(errLines[0]).toMatchObject({
        level: 'ERROR',
        message: 'Journal create failed',
        operation: 'journal-create',
        extraInfo: { step: 'cover_image', user_id: 7, error_name: 'Error' },
      });
      expect(JSON.stringify(errLines)).not.toContain('secret@example.com');
      expect(JSON.stringify(errLines)).not.toContain(SECRET_TITLE);
    });

    it('AC-5: update replaces stored cover_image with new file, moderates with traceCarrier(), and deletes old S3 asset', async () => {
      const { service, journalsRepository, helpers, aiModerationService, requestService } = build({
        user: { id: 7, public_id: 'pub-7' },
      });
      const traceSpy = vi.spyOn(requestService, 'traceCarrier');
      const oldKey = 'users/pub-7/journals/studio-notes/studio-notes-cover-old.webp';
      journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        slug: 'studio-notes',
        cover_image: oldKey,
        is_official: false,
        is_active: false,
        published_at: null,
      });
      journalsRepository.findFullById.mockImplementation(async () => {
        const updateArg = journalsRepository.updateForOwner.mock.calls[0][2];
        return makeFullJournal({ cover_image: updateArg.cover_image });
      });

      const result = await service.update(
        101,
        { remove_cover_image: true }, // new file must take precedence over remove_cover_image
        makeImageFile(),
      );

      const newKey = helpers.setAsset.mock.calls[0][0].path;
      expect(traceSpy).toHaveBeenCalledTimes(1);
      expect(aiModerationService.moderateContent).toHaveBeenCalledWith(
        `https://cdn.example.com/${newKey}`,
        { user_id: 7, moderated_for: 'journal_cover_101' },
        traceSpy.mock.results[0].value,
      );
      expect(journalsRepository.updateForOwner).toHaveBeenCalledWith(
        101,
        7,
        expect.objectContaining({ cover_image: newKey }),
      );
      expect(helpers.deleteAsset).toHaveBeenCalledTimes(1);
      expect(helpers.deleteAsset).toHaveBeenCalledWith(oldKey);
      expect(result.cover_image).toBe(`https://cdn.example.com/${newKey}`);
    });

    it('AC-5: update deletes previous S3 cover_image on remove_cover_image=true or cover_image: null (and skips external URLs)', async () => {
      const oldKey = 'users/pub-7/journals/studio-notes/studio-notes-cover-old.webp';

      // Case 1: remove_cover_image: true
      const ctx1 = build({ user: { id: 7 } });
      ctx1.journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        slug: 'studio-notes',
        cover_image: oldKey,
        is_official: false,
        is_active: false,
        published_at: null,
      });
      await ctx1.service.update(101, { remove_cover_image: true });
      expect(ctx1.journalsRepository.updateForOwner).toHaveBeenCalledWith(101, 7, {
        cover_image: null,
      });
      expect(ctx1.helpers.deleteAsset).toHaveBeenCalledWith(oldKey);

      // Case 2: cover_image: null
      const ctx2 = build({ user: { id: 7 } });
      ctx2.journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        slug: 'studio-notes',
        cover_image: oldKey,
        is_official: false,
        is_active: false,
        published_at: null,
      });
      await ctx2.service.update(101, { cover_image: null });
      expect(ctx2.journalsRepository.updateForOwner).toHaveBeenCalledWith(101, 7, {
        cover_image: null,
      });
      expect(ctx2.helpers.deleteAsset).toHaveBeenCalledWith(oldKey);

      // Case 3: external https:// URL is NOT deleted from S3
      const ctx3 = build({ user: { id: 7 } });
      ctx3.journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        slug: 'studio-notes',
        cover_image: 'https://external.example.com/pic.jpg',
        is_official: false,
        is_active: false,
        published_at: null,
      });
      await ctx3.service.update(101, { remove_cover_image: true });
      expect(ctx3.helpers.deleteAsset).not.toHaveBeenCalled();
    });

    it('AC-5: update cleans up newly uploaded cover_image on DB failure without deleting the previous S3 object', async () => {
      const { service, journalsRepository, helpers } = build({
        user: { id: 7, public_id: 'pub-7' },
      });
      const oldKey = 'users/pub-7/journals/studio-notes/studio-notes-cover-old.webp';
      journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        slug: 'studio-notes',
        cover_image: oldKey,
        is_official: false,
        is_active: false,
        published_at: null,
      });
      journalsRepository.updateForOwner.mockRejectedValue(new Error('db write failed'));

      await expect(service.update(101, {}, makeImageFile())).rejects.toThrow('db write failed');

      const newKey = helpers.setAsset.mock.calls[0][0].path;
      expect(helpers.deleteAsset).toHaveBeenCalledTimes(1);
      expect(helpers.deleteAsset).toHaveBeenCalledWith(newKey);
      expect(helpers.deleteAsset).not.toHaveBeenCalledWith(oldKey);
    });

    it('AC-5: update succeeds and logs cover_image_cleanup error when deleting previous S3 asset fails post-commit', async () => {
      const { service, journalsRepository, helpers, journalLines } = build({ user: { id: 7 } });
      const oldKey = 'users/pub-7/journals/studio-notes/studio-notes-cover-old.webp';
      journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        slug: 'studio-notes',
        cover_image: oldKey,
        is_official: false,
        is_active: false,
        published_at: null,
      });
      helpers.deleteAsset.mockRejectedValue(new Error('S3 delete failed'));

      const result = await service.update(101, { remove_cover_image: true });
      expect(result.id).toBe(101);

      const errLines = journalLines().filter((l) => l.level === 'ERROR');
      expect(errLines).toHaveLength(1);
      expect(errLines[0]).toMatchObject({
        level: 'ERROR',
        message: 'Journal cover image cleanup failed',
        channel: 'journals',
        operation: 'journal-update',
        extraInfo: {
          step: 'cover_image_cleanup',
          user_id: 7,
          journal_id: 101,
          error_name: 'Error',
        },
      });
    });

    it('AC-7: delete removes stored S3 cover_image after DB delete, skips external URLs, and tolerates cleanup failure with error log', async () => {
      const oldKey = 'users/pub-7/journals/studio-notes/studio-notes-cover-old.webp';

      // Stored key is deleted
      const ok = build({ user: { id: 7 } });
      ok.journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        cover_image: oldKey,
      });
      await expect(ok.service.delete(101)).resolves.toEqual({ deleted: true });
      expect(ok.helpers.deleteAsset).toHaveBeenCalledWith(oldKey);

      // External URL is not deleted
      const ext = build({ user: { id: 7 } });
      ext.journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        cover_image: 'https://cdn.example.com/external.jpg',
      });
      await expect(ext.service.delete(101)).resolves.toEqual({ deleted: true });
      expect(ext.helpers.deleteAsset).not.toHaveBeenCalled();

      // Cleanup failure logs error but still returns { deleted: true }
      const failCleanup = build({ user: { id: 7 } });
      failCleanup.journalsRepository.findById.mockResolvedValue({
        id: 101,
        user_id: 7,
        cover_image: oldKey,
      });
      failCleanup.helpers.deleteAsset.mockRejectedValue(new Error('S3 unavailable'));
      await expect(failCleanup.service.delete(101)).resolves.toEqual({ deleted: true });

      const errLines = failCleanup.journalLines().filter((l) => l.level === 'ERROR');
      expect(errLines).toHaveLength(1);
      expect(errLines[0]).toMatchObject({
        level: 'ERROR',
        message: 'Journal cover image cleanup failed',
        channel: 'journals',
        operation: 'journal-delete',
        extraInfo: {
          step: 'cover_image_cleanup',
          user_id: 7,
          journal_id: 101,
          error_name: 'Error',
        },
      });
    });
  });

  describe('public artist journals neighbours & asset signing (AC-2)', () => {
    it('AC-2: findByUsernameAndSlug with withNeighbours=true returns prev/next neighbours and resolves cover_image, author.avatar, and neighbour cover_image keys', async () => {
      const { service, journalsRepository, helpers } = build({
        canSeeHidden: false,
        language: 'PT',
      });
      const journal = makeFullJournal({
        id: 20,
        user_id: 7,
        slug: 'current-post',
        is_official: false,
        is_active: true,
        cover_image: 'users/pub-7/journals/current/cover.webp',
        published_at: new Date('2026-12-10T10:00:00.000Z'),
        author: {
          id: 7,
          username: 'artist7',
          name: 'Ada',
          surname: 'Lovelace',
          avatar: 'users/pub-7/avatar.webp',
          profession: 'Photographer',
        },
      });
      journalsRepository.findByUsernameAndSlug.mockResolvedValue(journal);
      journalsRepository.getNeighbours.mockResolvedValue({
        prev: {
          id: 30,
          slug: 'newer-post',
          title: 'Newer Post',
          cover_image: 'users/pub-7/journals/newer/cover.webp',
        },
        next: {
          id: 10,
          slug: 'older-post',
          title: 'Older Post',
          cover_image: null,
        },
      });

      const result = await service.findByUsernameAndSlug('artist7', 'current-post', {
        withNeighbours: true,
      });

      expect(journalsRepository.getNeighbours).toHaveBeenCalledWith(journal, 'PT');
      expect(result.cover_image).toBe('https://cdn.example.com/users/pub-7/journals/current/cover.webp');
      expect(result.author).toMatchObject({
        surname: 'Lovelace',
        profession: 'Photographer',
        avatar: 'https://cdn.example.com/users/pub-7/avatar.webp',
      });
      expect((result as { prev?: unknown; next?: unknown }).prev).toEqual({
        id: 30,
        slug: 'newer-post',
        title: 'Newer Post',
        cover_image: 'https://cdn.example.com/users/pub-7/journals/newer/cover.webp',
      });
      expect((result as { prev?: unknown; next?: unknown }).next).toEqual({
        id: 10,
        slug: 'older-post',
        title: 'Older Post',
        cover_image: null,
      });
      expect(helpers.getAsset).toHaveBeenCalledWith('users/pub-7/journals/current/cover.webp');
      expect(helpers.getAsset).toHaveBeenCalledWith('users/pub-7/avatar.webp');
      expect(helpers.getAsset).toHaveBeenCalledWith('users/pub-7/journals/newer/cover.webp');
    });

    it('AC-2: findByUsernameAndSlug skips getNeighbours when withNeighbours is false/omitted and leaves external https URLs untouched', async () => {
      const { service, journalsRepository, helpers } = build({ canSeeHidden: false });
      journalsRepository.findByUsernameAndSlug.mockResolvedValue(
        makeFullJournal({
          cover_image: 'https://external.example.com/cover.jpg',
          author: {
            id: 7,
            username: 'artist7',
            name: 'Ada',
            surname: 'Lovelace',
            avatar: 'https://external.example.com/avatar.jpg',
            profession: null,
          },
        }),
      );

      const result = await service.findByUsernameAndSlug('artist7', 'studio-notes', {
        withNeighbours: false,
      });

      expect(journalsRepository.getNeighbours).not.toHaveBeenCalled();
      expect(result).not.toHaveProperty('prev');
      expect(result).not.toHaveProperty('next');
      expect(helpers.getAsset).not.toHaveBeenCalled();
      expect(result.cover_image).toBe('https://external.example.com/cover.jpg');
      expect(result.author.avatar).toBe('https://external.example.com/avatar.jpg');
    });

    it('AC-2: findAllByUsername resolves both cover_image and author.avatar storage keys', async () => {
      const { service, journalsRepository } = build({ canSeeHidden: false });
      journalsRepository.findPage.mockResolvedValue({
        rows: [
          makeListItem({
            id: 1,
            is_official: false,
            is_active: true,
            cover_image: 'users/pub-7/journals/a/cover.webp',
            author: {
              id: 7,
              username: 'artist7',
              name: 'Ada',
              surname: 'Lovelace',
              avatar: 'users/pub-7/avatar.webp',
              profession: 'Painter',
            },
          }),
        ],
        pagination: { current_page: 1, last_page: 1, per_page: 4, total: 1 },
      });

      const rows = await service.findAllByUsername('artist7', { page: 1, per_page: 4 } as never);

      expect(rows[0].cover_image).toBe('https://cdn.example.com/users/pub-7/journals/a/cover.webp');
      expect(rows[0].author.avatar).toBe('https://cdn.example.com/users/pub-7/avatar.webp');
      expect(rows[0].author.surname).toBe('Lovelace');
    });

    it('AC-2: findByUsernameAndSlug throws 404 for inactive draft or internal journal when viewer cannot see hidden', async () => {
      const { service, journalsRepository } = build({ canSeeHidden: false });
      journalsRepository.findByUsernameAndSlug.mockResolvedValue(null);

      await expect(
        service.findByUsernameAndSlug('artist7', 'draft-or-internal', { withNeighbours: true }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(journalsRepository.findByUsernameAndSlug).toHaveBeenCalledWith(
        'artist7',
        'draft-or-internal',
        'EN',
        { includeInactive: false },
      );
      expect(journalsRepository.getNeighbours).not.toHaveBeenCalled();
    });
  });

  describe('public official journals neighbours & asset resolution (AC-2)', () => {
    it('AC-2: findPublicBySlug with withNeighbours=true returns prev/next neighbours and resolves cover_image, author.avatar, and neighbour cover_image keys', async () => {
      const { service, journalsRepository, helpers } = build({
        viewer: null,
        language: 'PT',
      });
      const journal = makeFullJournal({
        id: 20,
        user_id: 1,
        slug: 'platform-dispatch',
        is_official: true,
        is_active: true,
        cover_image: 'users/pub-1/journals/dispatch/cover.webp',
        published_at: new Date('2026-12-10T10:00:00.000Z'),
        author: {
          id: 1,
          username: 'a11studio',
          name: 'A11STUDIO',
          surname: null,
          avatar: 'users/pub-1/avatar.webp',
          profession: null,
        },
      });
      journalsRepository.findPublicBySlug.mockResolvedValue(journal);
      journalsRepository.getOfficialNeighbours.mockResolvedValue({
        prev: {
          id: 30,
          slug: 'newer-dispatch',
          title: 'Newer Dispatch',
          cover_image: 'users/pub-1/journals/newer/cover.webp',
        },
        next: {
          id: 10,
          slug: 'older-dispatch',
          title: 'Older Dispatch',
          cover_image: null,
        },
      });

      const result = await service.findPublicBySlug('platform-dispatch', {
        withNeighbours: true,
      });

      expect(journalsRepository.getOfficialNeighbours).toHaveBeenCalledWith(journal, 'PT');
      expect(result.cover_image).toBe('https://cdn.example.com/users/pub-1/journals/dispatch/cover.webp');
      expect(result.author.avatar).toBe('https://cdn.example.com/users/pub-1/avatar.webp');
      expect((result as { prev?: unknown; next?: unknown }).prev).toEqual({
        id: 30,
        slug: 'newer-dispatch',
        title: 'Newer Dispatch',
        cover_image: 'https://cdn.example.com/users/pub-1/journals/newer/cover.webp',
      });
      expect((result as { prev?: unknown; next?: unknown }).next).toEqual({
        id: 10,
        slug: 'older-dispatch',
        title: 'Older Dispatch',
        cover_image: null,
      });
      expect(helpers.getAsset).toHaveBeenCalledWith('users/pub-1/journals/dispatch/cover.webp');
      expect(helpers.getAsset).toHaveBeenCalledWith('users/pub-1/avatar.webp');
      expect(helpers.getAsset).toHaveBeenCalledWith('users/pub-1/journals/newer/cover.webp');
    });

    it('AC-2: findPublicBySlug without withNeighbours preserves FullJournal shape and skips getOfficialNeighbours', async () => {
      const { service, journalsRepository } = build({ viewer: null, language: 'EN' });
      journalsRepository.findPublicBySlug.mockResolvedValue(
        makeFullJournal({
          is_official: true,
          is_active: true,
          cover_image: 'https://external.example.com/cover.jpg',
        }),
      );

      const omittedResult = await service.findPublicBySlug('platform-dispatch');
      expect(journalsRepository.getOfficialNeighbours).not.toHaveBeenCalled();
      expect(omittedResult).not.toHaveProperty('prev');
      expect(omittedResult).not.toHaveProperty('next');

      const falseResult = await service.findPublicBySlug('platform-dispatch', {
        withNeighbours: false,
      });
      expect(journalsRepository.getOfficialNeighbours).not.toHaveBeenCalled();
      expect(falseResult).not.toHaveProperty('prev');
      expect(falseResult).not.toHaveProperty('next');
    });

    it('AC-2: findPublicBySlug throws 404 on draft for anonymous viewer even when withNeighbours=true, without calling getOfficialNeighbours', async () => {
      const { service, journalsRepository } = build({ viewer: null, language: 'EN' });
      journalsRepository.findPublicBySlug.mockResolvedValue(null);

      await expect(
        service.findPublicBySlug('draft-dispatch', { withNeighbours: true }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(journalsRepository.findPublicBySlug).toHaveBeenCalledWith('draft-dispatch', 'EN', {
        includeInactive: false,
      });
      expect(journalsRepository.getOfficialNeighbours).not.toHaveBeenCalled();
    });
  });

  describe('category restrictions & official logging (AC-6, AC-10)', () => {
    it('AC-6: create rejects non-admin attaching an is_internal_only category with 403 Forbidden before DB insert', async () => {
      const { service, journalsRepository, categoriesService } = build({
        user: { id: 7 },
        isAdmin: false,
      });
      categoriesService.assertCategoriesAllowedForUser.mockRejectedValueOnce(
        new ForbiddenException('You do not have permission to assign one or more selected categories.'),
      );

      await expect(
        service.create({
          title: 'My Post',
          content: SAMPLE_CONTENT,
          category_ids: [99],
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(categoriesService.assertCategoriesAllowedForUser).toHaveBeenCalledWith(
        [99],
        expect.objectContaining({ id: 7 }),
        { requireAllExist: true, allowedTypes: ['JOURNAL'] },
      );
      expect(journalsRepository.createJournal).not.toHaveBeenCalled();
    });

    it('AC-6: update rejects non-admin attaching an is_internal_only category with 403 Forbidden and non-JOURNAL category with 400 BadRequest before DB write', async () => {
      const nonAdmin = build({ user: { id: 7 }, isAdmin: false });
      nonAdmin.categoriesService.assertCategoriesAllowedForUser.mockRejectedValueOnce(
        new ForbiddenException('Restricted'),
      );

      await expect(
        nonAdmin.service.update(101, { category_ids: [99] }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(nonAdmin.categoriesService.assertCategoriesAllowedForUser).toHaveBeenCalledWith(
        [99],
        expect.objectContaining({ id: 7 }),
        { requireAllExist: true, allowedTypes: ['JOURNAL'] },
      );
      expect(nonAdmin.journalsRepository.updateForOwner).not.toHaveBeenCalled();
      expect(nonAdmin.journalsRepository.syncCategories).not.toHaveBeenCalled();

      const badType = build({ user: { id: 7 }, isAdmin: true });
      badType.categoriesService.assertCategoriesAllowedForUser.mockRejectedValueOnce(
        new BadRequestException('Categories must be of type: JOURNAL.'),
      );

      await expect(
        badType.service.update(101, { category_ids: [1] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(badType.journalsRepository.updateForOwner).not.toHaveBeenCalled();
      expect(badType.journalsRepository.syncCategories).not.toHaveBeenCalled();
    });

    it('AC-6: admin can attach an is_internal_only JOURNAL category on create and update', async () => {
      const { service, journalsRepository, categoriesService } = build({
        user: { id: 1 },
        isAdmin: true,
      });

      await service.create({
        title: 'Official Dispatch',
        content: SAMPLE_CONTENT,
        is_official: true,
        category_ids: [99],
      });

      expect(categoriesService.assertCategoriesAllowedForUser).toHaveBeenCalledWith(
        [99],
        expect.objectContaining({ id: 1 }),
        { requireAllExist: true, allowedTypes: ['JOURNAL'] },
      );
      expect(journalsRepository.syncCategories).toHaveBeenCalledWith(101, [99]);
    });

    it('AC-10: journal-create logs is_official: true (never is_internal) for official journals and never leaks content/title/email', async () => {
      const { service, journalLines } = build({
        user: { id: 1, email: 'admin@example.com' },
        isAdmin: true,
      });

      await service.create({
        title: SECRET_TITLE,
        content: SAMPLE_CONTENT,
        is_official: true,
        category_ids: [99],
      });

      const found = journalLines();
      expect(found).toHaveLength(2);
      expect(found[0]).toMatchObject({
        level: 'INFO',
        channel: 'journals',
        operation: 'journal-create',
        extraInfo: { user_id: 1, is_official: true },
      });
      expect(found[1]).toMatchObject({
        level: 'SUCCESS',
        channel: 'journals',
        operation: 'journal-create',
        extraInfo: { user_id: 1, journal_id: 101, is_official: true, category_count: 1 },
      });

      const dumped = JSON.stringify(found);
      expect(dumped).not.toContain('is_internal');
      expect(dumped).not.toContain(SECRET_BODY_TEXT);
      expect(dumped).not.toContain(SECRET_TITLE);
      expect(dumped).not.toContain('admin@example.com');
    });
  });
});
