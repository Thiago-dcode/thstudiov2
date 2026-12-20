import type { Mock } from 'vitest';
import { Query } from '@repo/database/facades';
import { JournalsRepository } from '../journals.repository';

vi.mock('@repo/database/facades', () => ({
  Query: {
    table: vi.fn(),
    raw: vi.fn(),
  },
}));

const sql = (q: string) => q.replace(/\s+/g, ' ').trim();

const journalRow = {
  id: 1,
  user_id: 9,
  title: 'T',
  slug: 'launch',
  content: { type: 'doc', content: [] },
  cover_image: null,
  is_official: true,
  is_active: true,
  published_at: null,
  seo_title: null,
  seo_description: null,
  created_at: new Date('2026-12-01T00:00:00.000Z'),
  updated_at: new Date('2026-12-01T00:00:00.000Z'),
  u_id: 9,
  username: 'a11',
  name: 'A',
  surname: null,
  avatar: null,
  profession: null,
};

describe('JournalsRepository primary category slug (journals-category-urls)', () => {
  let repository: JournalsRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    (Query.raw as Mock).mockResolvedValue({ rows: [] });
    repository = new JournalsRepository();
  });

  it('AC-1: the fragment picks the lowest-id public JOURNAL category only', () => {
    const fragment = sql(JournalsRepository.primaryPublicCategorySlugSql('j'));

    expect(fragment).toContain('pjc.journal_id = j.id');
    expect(fragment).toContain("pc.type = 'JOURNAL'");
    expect(fragment).toContain('pc.is_active = true');
    expect(fragment).toContain('pc.is_internal_only = false');
    expect(fragment).toContain('ORDER BY pc.id ASC LIMIT 1');
  });

  it('AC-1: findPublicBySlug selects the fragment and exposes primary_category_slug (string)', async () => {
    (Query.raw as Mock)
      .mockResolvedValueOnce({ rows: [{ ...journalRow, primary_category_slug: 'news' }] })
      .mockResolvedValueOnce({ rows: [] });

    const journal = await repository.findPublicBySlug('launch', 'EN');

    const [query] = (Query.raw as Mock).mock.calls[0] as [string];
    expect(sql(query)).toContain(
      `${sql(JournalsRepository.primaryPublicCategorySlugSql('j'))} AS primary_category_slug`,
    );
    expect(journal?.primary_category_slug).toBe('news');
  });

  it('AC-1: a journal with no public category yields primary_category_slug null', async () => {
    (Query.raw as Mock)
      .mockResolvedValueOnce({ rows: [{ ...journalRow, primary_category_slug: null }] })
      .mockResolvedValueOnce({ rows: [] });

    const journal = await repository.findByOwnerAndSlug(9, 'launch', 'EN');

    expect(journal?.primary_category_slug).toBeNull();
  });

  it('AC-1: findFullById selects the fragment', async () => {
    await repository.findFullById(1, 'EN');

    const [query] = (Query.raw as Mock).mock.calls[0] as [string];
    expect(sql(query)).toContain('AS primary_category_slug');
  });

  it('AC-1: getOfficialNeighbours selects primary_category_slug for both sides', async () => {
    const neighbour = { id: 2, slug: 'n', title: 'N', cover_image: null, primary_category_slug: 'news' };
    (Query.raw as Mock)
      .mockResolvedValueOnce({ rows: [neighbour] })
      .mockResolvedValueOnce({ rows: [neighbour] });

    const result = await repository.getOfficialNeighbours(
      { id: 1, published_at: null, created_at: new Date('2026-12-01T00:00:00.000Z') },
      'EN',
    );

    for (const [query] of (Query.raw as Mock).mock.calls as [string][]) {
      expect(sql(query)).toContain('AS primary_category_slug');
    }
    expect(result.next?.primary_category_slug).toBe('news');
    expect(result.prev?.primary_category_slug).toBe('news');
  });

  it('AC-2: sitemap query and count only include journals that have a primary category', async () => {
    (Query.raw as Mock).mockResolvedValueOnce({
      rows: [
        { slug: 'launch', category_slug: 'news', updated_at: '2026-12-14', cover_image: null },
      ],
    });
    const rows = await repository.getSitemapOfficialJournals(10, 0);
    expect(rows).toEqual([
      { slug: 'launch', category_slug: 'news', updated_at: '2026-12-14', cover_image: null },
    ]);
    const [listQuery] = (Query.raw as Mock).mock.calls[0] as [string];
    expect(sql(listQuery)).toContain('category_slug IS NOT NULL');
    expect(sql(listQuery)).toContain('pc.is_internal_only = false');

    (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ count: 1 }] });
    await repository.countSitemapOfficialJournals();
    const [countQuery] = (Query.raw as Mock).mock.calls[1] as [string];
    expect(sql(countQuery)).toContain(
      `${sql(JournalsRepository.primaryPublicCategorySlugSql('j'))} IS NOT NULL`,
    );
  });
});
