import type { Mock } from 'vitest';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { visibleAccountSql } from '@repo/common-lib/utils/artist-share-ready';
import { Query } from '@repo/database/facades';
import { JournalsRepository } from '../journals.repository';

vi.mock('@repo/database/facades', () => ({
  Query: {
    table: vi.fn(),
    raw: vi.fn(),
  },
}));

const sql = (q: string) => q.replace(/\s+/g, ' ').trim();

describe('JournalsRepository public categories + filters (journals-index-categories)', () => {
  let repository: JournalsRepository;
  let qb: Record<string, Mock>;

  beforeEach(() => {
    qb = {
      rawSelect: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      join: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      whereGroup: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      offset: vi.fn().mockReturnThis(),
      get: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      clone: vi.fn(),
    };
    qb.clone.mockReturnValue(qb);
    (Query.table as Mock).mockReturnValue(qb);
    (Query.raw as Mock).mockResolvedValue({ rows: [] });

    repository = new JournalsRepository();
    Object.assign(repository, { query: vi.fn(() => qb) });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const baseFilter = {
    lang: 'EN',
    isOfficial: true,
    includeInactive: false,
    visibleAccountsOnly: true,
    pagination: { paginated: true as const, page: 1, per_page: 10 },
  };

  describe('findPublicCategories', () => {
    it('AC-1: restricts to public JOURNAL categories with the shared listed-official predicate and visible-account SQL', async () => {
      await repository.findPublicCategories('EN');

      const [query, params] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
      const q = sql(query);
      expect(q).toContain(`FROM ${TABLES_ENUM.CATEGORIES} c`);
      expect(q).toContain("c.type = 'JOURNAL'");
      expect(q).toContain('c.is_active = true');
      expect(q).toContain('c.is_internal_only = false');
      expect(q).toContain(sql(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE));
      expect(q).toContain(sql(visibleAccountSql('u')));
      expect(q).toContain('COUNT(DISTINCT j.id)::int AS journal_count');
      expect(params).toHaveLength(1);
    });

    it('AC-2: the public predicate excludes drafts and non-official journals (is_active and is_official)', () => {
      const predicate = sql(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE);
      expect(predicate).toContain('j.is_active = true');
      expect(predicate).toContain('j.is_official = true');
      const visible = sql(visibleAccountSql('u'));
      expect(visible).toContain('u.is_active');
      expect(visible).toContain('u.banned');
      expect(visible).toContain('u.deletion_requested_at');
    });

    it('AC-3: uses COALESCE(translation, base) name with the language as the only parameter and orders by count then name', async () => {
      await repository.findPublicCategories('es');

      const [query, params] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
      const q = sql(query);
      expect(q).toContain('COALESCE(ct.name, c.name) AS name');
      expect(q).toContain(`LEFT JOIN ${TABLES_ENUM.CATEGORY_TRANSLATIONS} ct ON ct.category_id = c.id AND ct.language_code = $1`);
      expect(q).toContain('ORDER BY journal_count DESC, name ASC');
      expect(params).toEqual(['ES']);
    });

    it('AC-3: returns [] when no category qualifies', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [] });
      await expect(repository.findPublicCategories('EN')).resolves.toEqual([]);
    });

    it('AC-1: maps rows to {id,name,slug,journal_count} and coerces count to number', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({
        rows: [
          { id: 1, name: 'Process', slug: 'process', journal_count: '4', extra: 'x' },
          { id: 2, name: 'News', slug: 'news', journal_count: 1 },
        ],
      });
      await expect(repository.findPublicCategories('EN')).resolves.toEqual([
        { id: 1, name: 'Process', slug: 'process', journal_count: 4 },
        { id: 2, name: 'News', slug: 'news', journal_count: 1 },
      ]);
    });
  });

  describe('findPage category_slug', () => {
    it('AC-5: resolves the slug to an id (parameterised) and filters via one journal_categories join', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ id: 9 }] });

      await repository.findPage({ ...baseFilter, categorySlug: 'process' });

      const [query, params] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
      expect(sql(query)).toBe(`SELECT id FROM ${TABLES_ENUM.CATEGORIES} WHERE slug = $1 LIMIT 1`);
      expect(params).toEqual(['process']);

      const catJoins = qb.join.mock.calls.filter((c) => c[1] === TABLES_ENUM.JOURNAL_CATEGORIES);
      expect(catJoins).toHaveLength(1);
      expect(qb.where).toHaveBeenCalledWith('journal_categories.category_id', '=', 9);
    });

    it('AC-5: unknown slug matches nothing (category_id = -1, no leak of the unfiltered list)', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [] });

      await repository.findPage({ ...baseFilter, categorySlug: 'nope' });

      expect(qb.where).toHaveBeenCalledWith('journal_categories.category_id', '=', -1);
    });

    it('AC-5: category_id alone keeps current behaviour and does not query by slug', async () => {
      await repository.findPage({ ...baseFilter, categoryId: 5 });

      expect(Query.raw).not.toHaveBeenCalled();
      expect(qb.where).toHaveBeenCalledWith('journal_categories.category_id', '=', 5);
    });

    it('AC-5: category_id and slug that disagree match nothing, and one that agrees uses it', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ id: 9 }] });
      await repository.findPage({ ...baseFilter, categoryId: 4, categorySlug: 'process' });
      expect(qb.where).toHaveBeenCalledWith('journal_categories.category_id', '=', -1);

      qb.where.mockClear();
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ id: 9 }] });
      await repository.findPage({ ...baseFilter, categoryId: 9, categorySlug: 'process' });
      expect(qb.where).toHaveBeenCalledWith('journal_categories.category_id', '=', 9);
    });

    it('AC-6: the public predicates stay applied alongside category_slug', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ id: 9 }] });
      await repository.findPage({ ...baseFilter, categorySlug: 'process' });

      expect(qb.where).toHaveBeenCalledWith('journals.is_official', '=', true);
      expect(qb.where).toHaveBeenCalledWith('journals.is_active', '=', true);
      expect(qb.where).toHaveBeenCalledWith('users.is_active', '=', true);
      expect(qb.where).toHaveBeenCalledWith('users.banned', '=', false);
      expect(qb.where).toHaveBeenCalledWith('users.deletion_requested_at', '=', null);
    });
  });

  describe('findPage search', () => {
    const group = () => qb.whereGroup.mock.calls[0][0] as [string, string, string, string][];

    it('AC-6: matches translated title OR translated seo_description with unaccent ILIKE, parameter folded and lowercased', async () => {
      await repository.findPage({ ...baseFilter, search: 'Café' });

      expect(qb.whereGroup).toHaveBeenCalledTimes(1);
      const [title, desc] = group();
      expect(title[0]).toBe('unaccent(COALESCE(journal_translations.title, journals.title))');
      expect(title[1]).toBe('ILIKE');
      expect(title[2]).toBe('%cafe%');
      expect(title[3]).toBe('where');
      expect(desc[0]).toContain('journal_translations.seo_description');
      expect(desc[0]).toContain('journals.seo_description');
      expect(desc[0]).toMatch(/^unaccent\(/);
      expect(desc[1]).toBe('ILIKE');
      expect(desc[2]).toBe('%cafe%');
      expect(desc[3]).toBe('orWhere');
    });

    it('AC-6: escapes %, _ and backslash so they match literally', async () => {
      await repository.findPage({ ...baseFilter, search: '100%_a\\b' });

      const [title] = group();
      expect(title[2]).toBe('%100\\%\\_a\\\\b%');
    });

    it('AC-6: trims the text, and empty or whitespace-only search adds no clause', async () => {
      await repository.findPage({ ...baseFilter, search: '  Hello  ' });
      expect(group()[0][2]).toBe('%hello%');

      qb.whereGroup.mockClear();
      await repository.findPage({ ...baseFilter, search: '   ' });
      await repository.findPage({ ...baseFilter, search: '' });
      await repository.findPage({ ...baseFilter });
      expect(qb.whereGroup).not.toHaveBeenCalled();
    });

    it('AC-6: the user text is never interpolated into a raw SQL string (only passed as a parameter)', async () => {
      const evil = "x'; DROP TABLE journals; --";
      await repository.findPage({ ...baseFilter, search: evil });

      const g = group();
      expect(g[0][0]).not.toContain('DROP');
      expect(g[1][0]).not.toContain('DROP');
      const rawSelect = (qb.rawSelect.mock.calls[0][0] as string) ?? '';
      expect(rawSelect).not.toContain('DROP');
    });

    it('AC-6: q combines with category_slug and public predicates (AND)', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ id: 3 }] });
      await repository.findPage({ ...baseFilter, categorySlug: 'news', search: 'launch' });

      expect(qb.where).toHaveBeenCalledWith('journal_categories.category_id', '=', 3);
      expect(qb.whereGroup).toHaveBeenCalledTimes(1);
      expect(qb.where).toHaveBeenCalledWith('journals.is_official', '=', true);
      expect(qb.where).toHaveBeenCalledWith('journals.is_active', '=', true);
      expect(qb.where).toHaveBeenCalledWith('users.banned', '=', false);
    });

    it('AC-6: pagination total is computed from the same filtered query (count over the query builder)', async () => {
      await repository.findPage({ ...baseFilter, search: 'x' });
      // handleOffsetPagination counts over the filtered builder, never an unfiltered one.
      expect(qb.count).toHaveBeenCalled();
    });
  });
});
