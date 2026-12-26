import type { Mock } from 'vitest';
import { CategoriesRepository } from '../categories.repository';

describe('CategoriesRepository (AC-4, AC-5, AC-6)', () => {
  let repository: CategoriesRepository;
  let queryBuilder: Record<string, Mock>;
  let requestService: { language: string; pagination: unknown };

  beforeEach(() => {
    queryBuilder = {
      select: vi.fn().mockReturnThis(),
      join: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      whereGroup: vi.fn().mockReturnThis(),
      whereIn: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      offset: vi.fn().mockReturnThis(),
      random: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue([]),
      first: vi.fn().mockResolvedValue(null),
      exists: vi.fn().mockResolvedValue(false),
      count: vi.fn().mockResolvedValue(0),
      insertAndGet: vi.fn().mockResolvedValue({ id: 1, name: 'A11STUDIO', slug: 'a11studio', is_internal_only: true }),
      update: vi.fn().mockResolvedValue(undefined),
      clone: vi.fn(),
    };
    queryBuilder.clone.mockReturnValue(queryBuilder);

    requestService = { language: 'EN', pagination: null };
    repository = new CategoriesRepository(requestService as never);
    Object.assign(repository, {
      query: vi.fn(() => queryBuilder),
      handleOffsetPagination: vi.fn().mockResolvedValue(null),
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('AC-4: findAll enforces categories.is_internal_only = false for non-admins even when probed by ids, slugs, type=JOURNAL, search, or user_id', async () => {
    await repository.findAll({
      categories: [99],
      slugs: ['a11studio'],
      type: 'JOURNAL',
      search: 'a11',
      user_id: 7,
      paginated: false,
    });

    expect(queryBuilder.where).toHaveBeenCalledWith('categories.is_internal_only', '=', false);
    expect(queryBuilder.where).toHaveBeenCalledWith('categories.type', '=', 'JOURNAL');
    expect(queryBuilder.whereIn).toHaveBeenCalledWith('categories.id', [99]);
    expect(queryBuilder.whereIn).toHaveBeenCalledWith('categories.slug', ['a11studio']);
  });

  it('AC-4: findAll omits categories.is_internal_only = false when includeInternalOnly is true (admin)', async () => {
    await repository.findAll(
      { type: 'JOURNAL', paginated: false },
      { includeInternalOnly: true },
    );

    const whereCols = queryBuilder.where.mock.calls.map(([col]) => col);
    expect(whereCols).not.toContain('categories.is_internal_only');
    expect(queryBuilder.where).toHaveBeenCalledWith('categories.type', '=', 'JOURNAL');
  });

  it('AC-4: findAllActive excludes is_internal_only by default and includes it when includeInternalOnly is true', async () => {
    queryBuilder.get.mockResolvedValueOnce([
      {
        id: 1,
        name: 'Tutorial',
        slug: 'tutorial',
        tags: 'tutorial,guide',
        is_featured: false,
        is_active: true,
        is_internal_only: false,
        type: 'JOURNAL',
        parent_id: null,
        ai_selectable: false,
      },
    ]);

    const pub = await repository.findAllActive();
    expect(queryBuilder.where).toHaveBeenCalledWith('is_active', '=', true);
    expect(queryBuilder.where).toHaveBeenCalledWith('is_internal_only', '=', false);
    expect(pub[0]).toMatchObject({ id: 1, slug: 'tutorial', is_internal_only: false, type: 'JOURNAL' });

    queryBuilder.where.mockClear();
    queryBuilder.get.mockResolvedValueOnce([
      {
        id: 99,
        name: 'A11STUDIO',
        slug: 'a11studio',
        tags: 'a11studio,official',
        is_featured: false,
        is_active: true,
        is_internal_only: true,
        type: 'JOURNAL',
        parent_id: null,
        ai_selectable: false,
      },
    ]);

    const admin = await repository.findAllActive({ includeInternalOnly: true });
    expect(queryBuilder.where).toHaveBeenCalledWith('is_active', '=', true);
    expect(queryBuilder.where).not.toHaveBeenCalledWith('is_internal_only', '=', false);
    expect(admin[0]).toMatchObject({ id: 99, slug: 'a11studio', is_internal_only: true });
  });

  it('findAllActive({ localized: true }) joins category_translations for request language and falls back to canonical name', async () => {
    requestService.language = 'ES';
    queryBuilder.get.mockResolvedValueOnce([
      {
        id: 1,
        name: 'Opinion',
        tr_name: 'Opinión',
        slug: 'opinion',
        tags: 'opinion,opinión',
        is_featured: false,
        is_active: true,
        is_internal_only: false,
        type: 'JOURNAL',
        parent_id: null,
        ai_selectable: false,
      },
      {
        id: 2,
        name: 'POV',
        tr_name: null,
        slug: 'pov',
        tags: 'pov',
        is_featured: false,
        is_active: true,
        is_internal_only: false,
        type: 'JOURNAL',
        parent_id: null,
        ai_selectable: false,
      },
    ]);

    const localized = await repository.findAllActive({ localized: true });
    expect(queryBuilder.join).toHaveBeenCalledWith(
      'id',
      'category_translations',
      'category_id',
      'LEFT',
      "AND category_translations.language_code = 'ES'",
    );
    expect(queryBuilder.where).toHaveBeenCalledWith('categories.is_active', '=', true);
    expect(queryBuilder.where).toHaveBeenCalledWith('categories.is_internal_only', '=', false);
    expect(localized[0]).toMatchObject({ id: 1, name: 'Opinión', slug: 'opinion' });
    expect(localized[1]).toMatchObject({ id: 2, name: 'POV', slug: 'pov' });
  });

  it('AC-5: findAll without an explicit type filter excludes TAGS, TECHNIQUE, and JOURNAL', async () => {
    await repository.findAll({ paginated: false });

    expect(queryBuilder.where).toHaveBeenCalledWith('categories.type', '!=', 'TAGS');
    expect(queryBuilder.where).toHaveBeenCalledWith('categories.type', '!=', 'TECHNIQUE');
    expect(queryBuilder.where).toHaveBeenCalledWith('categories.type', '!=', 'JOURNAL');
    expect(queryBuilder.where).toHaveBeenCalledWith('categories.is_active', '=', true);
  });

  it('AC-5: findAll with type=JOURNAL queries active JOURNAL categories (filtered by is_internal_only for non-admin)', async () => {
    await repository.findAll({ type: 'JOURNAL', paginated: false });

    expect(queryBuilder.where).toHaveBeenCalledWith('categories.type', '=', 'JOURNAL');
    expect(queryBuilder.where).toHaveBeenCalledWith('categories.is_internal_only', '=', false);
    expect(queryBuilder.where).toHaveBeenCalledWith('categories.is_active', '=', true);
    expect(queryBuilder.where).not.toHaveBeenCalledWith('categories.type', '!=', 'JOURNAL');
  });

  it('AC-6: findByIdsWithFlags returns normalized { id, is_internal_only, type } rows and short-circuits on empty input', async () => {
    await expect(repository.findByIdsWithFlags([])).resolves.toEqual([]);
    expect(queryBuilder.whereIn).not.toHaveBeenCalled();

    queryBuilder.get.mockResolvedValueOnce([
      { id: 10, is_internal_only: false, type: 'JOURNAL' },
      { id: 99, is_internal_only: true, type: 'JOURNAL' },
    ]);

    const rows = await repository.findByIdsWithFlags([10, 99]);
    expect(queryBuilder.select).toHaveBeenCalledWith(['id', 'is_internal_only', 'type']);
    expect(queryBuilder.whereIn).toHaveBeenCalledWith('id', [10, 99]);
    expect(rows).toEqual([
      { id: 10, is_internal_only: false, type: 'JOURNAL' },
      { id: 99, is_internal_only: true, type: 'JOURNAL' },
    ]);
  });

  it('AC-6: create persists is_internal_only (explicit true or default false)', async () => {
    await repository.create({
      name: 'A11STUDIO',
      slug: 'a11studio',
      tags: 'a11studio',
      thumbnail: null,
      is_featured: false,
      is_active: true,
      is_internal_only: true,
      type: 'JOURNAL',
      parent_id: null,
    });

    const [cols, values] = queryBuilder.insertAndGet.mock.calls[0] as [string[], unknown[]];
    const idx = cols.indexOf('is_internal_only');
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(values[idx]).toBe(true);
  });
});
