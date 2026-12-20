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

describe('JournalsRepository artist-scoped categories (artist-journals-filters)', () => {
  let repository: JournalsRepository;

  beforeEach(() => {
    (Query.raw as Mock).mockResolvedValue({ rows: [] });
    repository = new JournalsRepository();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  const lastCall = () => (Query.raw as Mock).mock.calls.at(-1) as [string, unknown[]];

  it('AC-5: the shared artist predicate is active, non-official and owner-bound to $2', () => {
    const p = sql(JournalsRepository.PUBLIC_ARTIST_JOURNAL_PREDICATE);
    expect(p).toContain('j.is_active = true');
    expect(p).toContain('j.is_official = false');
    expect(p).toContain('j.user_id = $2');
  });

  it('AC-5: with ownerId, uses the artist predicate, binds [lang, ownerId] and omits the official/visible-account SQL', async () => {
    await repository.findPublicCategories('es', { ownerId: 42 });

    const [query, params] = lastCall();
    const q = sql(query);
    expect(q).toContain(sql(JournalsRepository.PUBLIC_ARTIST_JOURNAL_PREDICATE));
    expect(q).not.toContain(sql(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE));
    expect(q).not.toContain(sql(visibleAccountSql('u')));
    expect(q).not.toContain('42');
    expect(params).toEqual(['ES', 42]);
  });

  it('AC-5: the scoped query keeps the category filters, translation fallback, grouping and order', async () => {
    await repository.findPublicCategories('EN', { ownerId: 7 });

    const q = sql(lastCall()[0]);
    expect(q).toContain("c.type = 'JOURNAL'");
    expect(q).toContain('c.is_active = true');
    expect(q).toContain('c.is_internal_only = false');
    expect(q).toContain('COALESCE(ct.name, c.name) AS name');
    expect(q).toContain(
      `LEFT JOIN ${TABLES_ENUM.CATEGORY_TRANSLATIONS} ct ON ct.category_id = c.id AND ct.language_code = $1`,
    );
    expect(q).toContain('COUNT(DISTINCT j.id)::int AS journal_count');
    expect(q).toContain('GROUP BY c.id, COALESCE(ct.name, c.name), c.slug');
    expect(q).toContain('ORDER BY journal_count DESC, name ASC');
  });

  it('AC-5: ownerId 0-like falsy values are still treated as a scope only when defined', async () => {
    await repository.findPublicCategories('EN', {});
    const [query, params] = lastCall();
    expect(sql(query)).toContain(sql(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE));
    expect(params).toEqual(['EN']);
  });

  it('AC-6: without a scope the SQL is the official one: listed-official predicate + visible-account SQL, [lang] only', async () => {
    await repository.findPublicCategories('EN');

    const [query, params] = lastCall();
    const q = sql(query);
    expect(q).toContain(
      `${sql(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE)} AND ${sql(visibleAccountSql('u'))}`,
    );
    expect(q).not.toContain('j.user_id = $2');
    expect(q).not.toContain('PUBLIC_ARTIST');
    expect(params).toEqual(['EN']);
  });

  it('AC-6: scoped and unscoped queries differ only in the visibility predicate (one shared SQL body)', async () => {
    await repository.findPublicCategories('EN');
    const official = sql(lastCall()[0]);
    await repository.findPublicCategories('EN', { ownerId: 1 });
    const scoped = sql(lastCall()[0]);

    const officialPredicate = `${sql(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE)} AND ${sql(visibleAccountSql('u'))}`;
    expect(official.replace(officialPredicate, '@@')).toBe(
      scoped.replace(sql(JournalsRepository.PUBLIC_ARTIST_JOURNAL_PREDICATE), '@@'),
    );
  });

  it('AC-5: maps rows, coerces journal_count to a number and returns [] for an artist with none', async () => {
    (Query.raw as Mock).mockResolvedValueOnce({
      rows: [{ id: 1, name: 'Process', slug: 'process', journal_count: '3', extra: 'x' }],
    });
    await expect(repository.findPublicCategories('EN', { ownerId: 1 })).resolves.toEqual([
      { id: 1, name: 'Process', slug: 'process', journal_count: 3 },
    ]);
    await expect(repository.findPublicCategories('EN', { ownerId: 2 })).resolves.toEqual([]);
  });
});
