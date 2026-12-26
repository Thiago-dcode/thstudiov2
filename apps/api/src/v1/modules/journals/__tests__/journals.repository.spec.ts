import type { Mock } from 'vitest';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import type { TiptapContent } from '@repo/common-lib/types/journal';
import { artistShareReadySql, visibleAccountSql } from '@repo/common-lib/utils/artist-share-ready';
import { Query } from '@repo/database/facades';
import { JournalsRepository } from '../journals.repository';

vi.mock('@repo/database/facades', () => ({
  Query: {
    table: vi.fn(),
    raw: vi.fn(),
  },
}));

const sql = (q: string) => q.replace(/\s+/g, ' ').trim();
const DOC: TiptapContent = { type: 'doc', content: [{ type: 'paragraph' }] };

describe('JournalsRepository (AC-2, AC-3, AC-4, AC-6, AC-7)', () => {
  let repository: JournalsRepository;
  let queryBuilder: Record<string, Mock>;

  beforeEach(() => {
    queryBuilder = {
      rawSelect: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      join: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      offset: vi.fn().mockReturnThis(),
      exists: vi.fn().mockResolvedValue(false),
      insertAndGet: vi.fn().mockResolvedValue({ id: 1, slug: 'post' }),
      first: vi.fn().mockResolvedValue(null),
      get: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
      clone: vi.fn(),
    };
    queryBuilder.clone.mockReturnValue(queryBuilder);
    (Query.table as Mock).mockReturnValue(queryBuilder);
    (Query.raw as Mock).mockResolvedValue({ rows: [] });

    repository = new JournalsRepository();
    Object.assign(repository, {
      query: vi.fn(() => queryBuilder),
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('AC-2: createJournal serializes content JSONB with JSON.stringify and persists cover_image', async () => {
    await repository.createJournal({
      user_id: 7,
      title: 'Post',
      slug: 'post',
      content: DOC,
      cover_image: 'https://cdn.example.com/banner.jpg',
      is_official: false,
      is_active: false,
      published_at: null,
      seo_title: 'SEO',
      seo_description: 'Desc',
    });

    expect(queryBuilder.insertAndGet).toHaveBeenCalledTimes(1);
    const [columns, values] = queryBuilder.insertAndGet.mock.calls[0] as [string[], unknown[]];
    const contentIdx = columns.indexOf('content');
    const coverIdx = columns.indexOf('cover_image');
    expect(contentIdx).toBeGreaterThanOrEqual(0);
    expect(values[contentIdx]).toBe(JSON.stringify(DOC));
    expect(coverIdx).toBeGreaterThanOrEqual(0);
    expect(values[coverIdx]).toBe('https://cdn.example.com/banner.jpg');
  });

  it('AC-6: updateForOwner serializes content JSONB, supports setting and clearing cover_image to NULL, and never updates slug', async () => {
    (Query.raw as Mock).mockResolvedValue({ rows: [{ id: 101, user_id: 7 }] });

    await repository.updateForOwner(101, 7, {
      title: 'New Title',
      content: DOC,
      cover_image: null,
    });

    expect(Query.raw).toHaveBeenCalledTimes(1);
    const [query, params] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
    const normalized = sql(query);
    expect(normalized).toContain(`UPDATE ${TABLES_ENUM.JOURNALS}`);
    expect(normalized).toContain('cover_image = NULL');
    expect(normalized).not.toContain('slug =');
    expect(normalized).toMatch(/WHERE id = \$\d+ AND user_id = \$\d+/);
    expect(params).toContain(JSON.stringify(DOC));
  });

  it('AC-4: findPublicBySlug enforces visible account predicates, is_official = true, and COALESCE translation fallback', async () => {
    (Query.raw as Mock).mockResolvedValueOnce({
      rows: [
        {
          id: 10,
          user_id: 1,
          title: 'Translated',
          slug: 'launch',
          content: DOC,
          cover_image: null,
          is_official: true,
          is_active: true,
          published_at: null,
          seo_title: null,
          seo_description: null,
          created_at: new Date(),
          updated_at: new Date(),
          u_id: 1,
          username: 'admin',
          name: 'Admin',
          avatar: null,
          u_is_share_ready: true,
        },
      ],
    });
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [] });

    await repository.findPublicBySlug('launch', 'ES', { includeInactive: false });

    const [query, params] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
    const normalized = sql(query);
    expect(normalized).toContain('COALESCE(jt.title, j.title) AS title');
    expect(normalized).toContain('COALESCE(jt.content, j.content) AS content');
    expect(normalized).toContain('j.is_official = true');
    expect(normalized).toContain('j.is_active = true');
    expect(normalized).toContain('u.is_active = true');
    expect(normalized).toContain('u.banned = false');
    expect(normalized).toContain('u.deletion_requested_at IS NULL');
    expect(params).toEqual(['launch', 'ES']);
  });

  it('AC-3: findPage with visibleAccountsOnly enforces active, non-banned, non-pending-deletion accounts', async () => {
    await repository.findPage({
      lang: 'EN',
      isOfficial: true,
      includeInactive: false,
      visibleAccountsOnly: true,
      pagination: { paginated: true, page: 1, per_page: 10 },
    });

    expect(queryBuilder.where).toHaveBeenCalledWith('journals.is_official', '=', true);
    expect(queryBuilder.where).toHaveBeenCalledWith('journals.is_active', '=', true);
    expect(queryBuilder.where).toHaveBeenCalledWith('users.is_active', '=', true);
    expect(queryBuilder.where).toHaveBeenCalledWith('users.banned', '=', false);
    expect(queryBuilder.where).toHaveBeenCalledWith('users.deletion_requested_at', '=', null);
  });

  it('AC-7: deleteByIdForOwner scopes DELETE to id and user_id', async () => {
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ id: 101 }] });

    const deleted = await repository.deleteByIdForOwner(101, 7);
    expect(deleted).toBe(true);
    const [query, params] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
    expect(sql(query)).toBe(
      `DELETE FROM ${TABLES_ENUM.JOURNALS} WHERE id = $1 AND user_id = $2 RETURNING id`,
    );
    expect(params).toEqual([101, 7]);
  });

  it('AC-2: findPage omits is_official and is_active predicates when isOfficial is undefined and includeInactive is true', async () => {
    await repository.findPage({
      lang: 'EN',
      userId: 7,
      includeInactive: true,
      visibleAccountsOnly: false,
      pagination: { paginated: true, page: 1, per_page: 20 },
    });

    expect(queryBuilder.where).toHaveBeenCalledWith('journals.user_id', '=', 7);
    const whereColumns = queryBuilder.where.mock.calls.map((c) => c[0]);
    expect(whereColumns).not.toContain('journals.is_official');
    expect(whereColumns).not.toContain('journals.is_active');
    expect(whereColumns).not.toContain('users.is_active');
  });

  it('AC-5: findByOwnerAndSlug returns owned journal (official or non-official, active or draft) and supports optional isOfficial disambiguator', async () => {
    const sampleRow = {
      id: 20,
      user_id: 7,
      title: 'Owner Draft',
      slug: 'owner-draft',
      content: DOC,
      cover_image: 'users/pub-7/journals/owner-draft/owner-draft-cover-1.webp',
      is_official: true,
      is_active: false,
      published_at: null,
      seo_title: null,
      seo_description: null,
      created_at: new Date(),
      updated_at: new Date(),
      u_id: 7,
      username: 'artist7',
      name: 'Artist Seven',
      avatar: null,
      u_is_share_ready: false,
    };

    // Without isOfficial disambiguator
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [sampleRow] });
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [] });

    const found = await repository.findByOwnerAndSlug(7, 'owner-draft', 'ES');
    expect(found).not.toBeNull();
    expect(found!.id).toBe(20);
    expect(found!.is_official).toBe(true);
    expect(found!.is_active).toBe(false);

    const [q1, p1] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
    const normalized1 = sql(q1);
    expect(normalized1).toContain('COALESCE(jt.title, j.title) AS title');
    expect(normalized1).toContain('WHERE j.user_id = $1 AND j.slug = $2');
    expect(normalized1).not.toContain('j.is_official =');
    expect(normalized1).not.toContain('j.is_active = true');
    expect(p1).toEqual([7, 'owner-draft', 'ES']);

    // With isOfficial disambiguator
    (Query.raw as Mock).mockClear();
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [sampleRow] });
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [] });

    await repository.findByOwnerAndSlug(7, 'owner-draft', 'EN', { isOfficial: true });
    const [q2, p2] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
    expect(sql(q2)).toContain('AND j.is_official = $4');
    expect(p2).toEqual([7, 'owner-draft', 'EN', true]);

    // Missing row returns null
    (Query.raw as Mock).mockClear();
    (Query.raw as Mock).mockResolvedValueOnce({ rows: [] });
    await expect(repository.findByOwnerAndSlug(7, 'missing', 'EN')).resolves.toBeNull();
  });

  describe('public artist journals (AC-2, AC-3)', () => {
    it('AC-2: LISTED_JOURNAL_PREDICATE enforces active non-official journals', () => {
      expect(JournalsRepository.LISTED_JOURNAL_PREDICATE).toBe(
        'j.is_active = true AND j.is_official = false',
      );
    });

    it('AC-2: findByUsernameAndSlug selects and maps author.surname, author.profession, and author.is_share_ready', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({
        rows: [
          {
            id: 42,
            user_id: 7,
            title: 'Light in Lisbon',
            slug: 'light-in-lisbon',
            content: DOC,
            cover_image: 'users/pub-7/journals/light/cover.webp',
            is_official: false,
            is_active: true,
            published_at: new Date('2026-12-10T09:00:00.000Z'),
            seo_title: null,
            seo_description: null,
            created_at: new Date('2026-12-10T08:00:00.000Z'),
            updated_at: new Date('2026-12-12T10:00:00.000Z'),
            u_id: 7,
            username: 'ada',
            name: 'Ada',
            surname: 'Lovelace',
            avatar: 'users/pub-7/avatar.webp',
            profession: 'Photographer',
            u_is_share_ready: true,
          },
        ],
      });
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [] });

      const result = await repository.findByUsernameAndSlug('ada', 'light-in-lisbon', 'EN', {
        includeInactive: false,
      });

      const [query] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
      const normalized = sql(query);
      expect(normalized).toContain('u.surname');
      expect(normalized).toContain('u.profession');
      expect(normalized).toContain('j.is_official = false');
      expect(normalized).toContain('j.is_active = true');
      expect(result?.author).toEqual({
        id: 7,
        username: 'ada',
        name: 'Ada',
        surname: 'Lovelace',
        avatar: 'users/pub-7/avatar.webp',
        profession: 'Photographer',
        is_share_ready: true,
      });
    });

    it('AC-7: findPage selects a bounded excerpt_source only for blank descriptions and no bare content', async () => {
      await repository.findPage({
        lang: 'EN',
        userId: 7,
        pagination: { paginated: true, page: 1, per_page: 4 },
      });

      const select = sql(queryBuilder.rawSelect.mock.calls[0]?.[0] as string);
      expect(select).toContain('CASE WHEN NULLIF(btrim(COALESCE(journal_translations.seo_description, journals.seo_description, \'\')), \'\') IS NULL');
      expect(select).toContain('COALESCE(journal_translations.content, journals.content)');
      expect(select).toContain("'$.content[0 to 11]'");
      expect(select).toContain('AS excerpt_source');
      expect(select).not.toMatch(/journals\.content(?!\))/);
      expect(select).not.toMatch(/AS content\b/);
    });

    it('AC-1/AC-2/AC-4: findPage maps excerpt from seo_description or body and drops content/excerpt_source', async () => {
      const row = (id: number, seo: string | null, source: TiptapContent | null) => ({
        id,
        user_id: 7,
        title: 'T',
        slug: `s-${id}`,
        cover_image: null,
        is_official: false,
        is_active: true,
        published_at: null,
        seo_title: null,
        seo_description: seo,
        excerpt_source: source,
        created_at: new Date(),
        updated_at: new Date(),
        u_id: 7,
        username: 'u',
        name: 'N',
        surname: null,
        avatar: null,
        profession: null,
      });
      queryBuilder.get.mockResolvedValue([
        row(1, '  Written description  ', null),
        row(2, '   ', {
          type: 'doc',
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: 'Body   text' }] },
            { type: 'codeBlock', content: [{ type: 'text', text: 'skip me' }] },
          ],
        }),
        row(3, null, null),
      ]);

      const { rows } = await repository.findPage({
        lang: 'EN',
        userId: 7,
        pagination: { paginated: true, page: 1, per_page: 4 },
      });

      expect(rows.map((r) => r.excerpt)).toEqual(['Written description', 'Body text', '']);
      for (const r of rows) {
        expect(r).not.toHaveProperty('content');
        expect(r).not.toHaveProperty('excerpt_source');
      }
    });

    it('AC-2: findPage aligns list ordering with COALESCE(published_at, created_at) DESC, created_at DESC, id DESC and projects surname/profession', async () => {
      await repository.findPage({
        lang: 'EN',
        userId: 7,
        isOfficial: false,
        includeInactive: false,
        pagination: { paginated: true, page: 1, per_page: 4 },
      });

      const rawSelectArg = queryBuilder.rawSelect.mock.calls[0]?.[0] as string;
      expect(rawSelectArg).toContain('users.surname');
      expect(rawSelectArg).toContain('users.profession');
      expect(queryBuilder.orderBy).toHaveBeenNthCalledWith(
        1,
        'COALESCE(journals.published_at, journals.created_at)',
        'DESC',
      );
      expect(queryBuilder.orderBy).toHaveBeenNthCalledWith(2, 'journals.created_at', 'DESC');
      expect(queryBuilder.orderBy).toHaveBeenNthCalledWith(3, 'journals.id', 'DESC');
    });

    it('AC-2: getNeighbours queries next (older, < / DESC) and prev (newer, > / ASC) using LISTED_JOURNAL_PREDICATE, deterministic tuple, and translation fallback', async () => {
      const older = {
        id: 10,
        slug: 'older-post',
        title: 'Older',
        cover_image: 'k/older.webp',
      };
      const newer = {
        id: 30,
        slug: 'newer-post',
        title: 'Newer',
        cover_image: null,
      };
      (Query.raw as Mock)
        .mockResolvedValueOnce({ rows: [older] })
        .mockResolvedValueOnce({ rows: [newer] });

      const publishedAt = new Date('2026-12-10T12:00:00.000Z');
      const createdAt = new Date('2026-12-09T10:00:00.000Z');

      const neighbours = await repository.getNeighbours(
        { id: 20, user_id: 7, published_at: publishedAt, created_at: createdAt },
        'ES',
      );

      expect(neighbours).toEqual({ prev: newer, next: older });
      expect(Query.raw).toHaveBeenCalledTimes(2);

      const [nextSql, nextParams] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
      const [prevSql, prevParams] = (Query.raw as Mock).mock.calls[1] as [string, unknown[]];

      for (const q of [nextSql, prevSql]) {
        const normalized = sql(q);
        expect(normalized).toContain('INNER JOIN journals cur ON cur.id = $2');
        expect(normalized).toContain('j.user_id = $1');
        expect(normalized).toContain('j.id <> cur.id');
        expect(normalized).toContain(JournalsRepository.LISTED_JOURNAL_PREDICATE);
        expect(normalized).toContain('COALESCE(jt.title, j.title) AS title');
        expect(normalized).toContain('jt.language_code = $3');
        expect(normalized).toContain('LIMIT 1');
      }

      expect(sql(nextSql)).toContain(
        '(COALESCE(j.published_at, j.created_at), j.created_at, j.id) < (COALESCE(cur.published_at, cur.created_at), cur.created_at, cur.id)',
      );
      expect(sql(nextSql)).toContain(
        'ORDER BY COALESCE(j.published_at, j.created_at) DESC, j.created_at DESC, j.id DESC',
      );

      expect(sql(prevSql)).toContain(
        '(COALESCE(j.published_at, j.created_at), j.created_at, j.id) > (COALESCE(cur.published_at, cur.created_at), cur.created_at, cur.id)',
      );
      expect(sql(prevSql)).toContain(
        'ORDER BY COALESCE(j.published_at, j.created_at) ASC, j.created_at ASC, j.id ASC',
      );

      const expectedParams = [7, 20, 'ES'];
      expect(nextParams).toEqual(expectedParams);
      expect(prevParams).toEqual(expectedParams);
    });

    it('AC-2: getNeighbours falls back to created_at when published_at is null and returns nulls when empty', async () => {
      (Query.raw as Mock)
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });

      const createdAt = new Date('2026-12-09T10:00:00.000Z');
      const neighbours = await repository.getNeighbours(
        { id: 20, user_id: 7, published_at: null, created_at: createdAt },
        'EN',
      );

      expect(neighbours).toEqual({ prev: null, next: null });
      const [, params] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
      expect(params).toEqual([7, 20, 'EN']);
    });

    it('AC-3: countSitemapJournals enforces LISTED_JOURNAL_PREDICATE, visibleAccountSql, and artistShareReadySql', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ count: 14 }] });

      const count = await repository.countSitemapJournals();

      expect(count).toBe(14);
      const [query] = (Query.raw as Mock).mock.calls[0] as [string];
      const normalized = sql(query);
      expect(normalized).toContain(`FROM ${TABLES_ENUM.JOURNALS} j`);
      expect(normalized).toContain(JournalsRepository.LISTED_JOURNAL_PREDICATE);
      expect(normalized).toContain(sql(visibleAccountSql('u')));
      expect(normalized).toContain(sql(artistShareReadySql('u.id')));
    });

    it('AC-3: getSitemapJournals enforces visibility/share-ready predicates, paginates with LIMIT/OFFSET, and maps rows', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({
        rows: [
          {
            username: 'ada',
            slug: 'light-in-lisbon',
            updated_at: '2026-12-14T10:00:00.000Z',
            cover_image: 'users/pub-7/journals/light/cover.webp',
          },
          {
            username: 'ada',
            slug: 'no-cover',
            updated_at: '2026-12-13T10:00:00.000Z',
            cover_image: undefined,
          },
        ],
      });

      const rows = await repository.getSitemapJournals(2000, 4000);

      expect(rows).toEqual([
        {
          username: 'ada',
          slug: 'light-in-lisbon',
          updated_at: '2026-12-14T10:00:00.000Z',
          cover_image: 'users/pub-7/journals/light/cover.webp',
        },
        {
          username: 'ada',
          slug: 'no-cover',
          updated_at: '2026-12-13T10:00:00.000Z',
          cover_image: null,
        },
      ]);

      const [query, params] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
      const normalized = sql(query);
      expect(normalized).toContain(JournalsRepository.LISTED_JOURNAL_PREDICATE);
      expect(normalized).toContain(sql(visibleAccountSql('u')));
      expect(normalized).toContain(sql(artistShareReadySql('u.id')));
      expect(normalized).toContain('ORDER BY j.id ASC LIMIT $1 OFFSET $2');
      expect(params).toEqual([2000, 4000]);
    });
  });

  describe('public official journals (AC-2, AC-3)', () => {
    it('AC-2: LISTED_OFFICIAL_JOURNAL_PREDICATE enforces active official journals', () => {
      expect(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE).toBe(
        'j.is_active = true AND j.is_official = true',
      );
    });

    it('AC-2: getOfficialNeighbours queries next (older, < / DESC) and prev (newer, > / ASC) with j.id <> cur.id, LISTED_OFFICIAL_JOURNAL_PREDICATE, visibleAccountSql, and translation fallback', async () => {
      const older = {
        id: 10,
        slug: 'older-dispatch',
        title: 'Older',
        cover_image: 'k/older.webp',
      };
      const newer = {
        id: 30,
        slug: 'newer-dispatch',
        title: 'Newer',
        cover_image: null,
      };
      (Query.raw as Mock)
        .mockResolvedValueOnce({ rows: [older] })
        .mockResolvedValueOnce({ rows: [newer] });

      const neighbours = await repository.getOfficialNeighbours(
        {
          id: 20,
          published_at: new Date('2026-12-10T12:00:00.000Z'),
          created_at: new Date('2026-12-09T10:00:00.000Z'),
        },
        'ES',
      );

      expect(neighbours).toEqual({ prev: newer, next: older });
      expect(Query.raw).toHaveBeenCalledTimes(2);

      const [nextSql, nextParams] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
      const [prevSql, prevParams] = (Query.raw as Mock).mock.calls[1] as [string, unknown[]];

      for (const q of [nextSql, prevSql]) {
        const normalized = sql(q);
        expect(normalized).toContain(`INNER JOIN ${TABLES_ENUM.JOURNALS} cur ON cur.id = $1`);
        expect(normalized).toContain(`INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id`);
        expect(normalized).toContain('j.id <> cur.id');
        expect(normalized).toContain(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE);
        expect(normalized).toContain(sql(visibleAccountSql('u')));
        expect(normalized).toContain('COALESCE(jt.title, j.title) AS title');
        expect(normalized).toContain('jt.language_code = $2');
        expect(normalized).toContain('LIMIT 1');
        expect(normalized).not.toContain('j.user_id =');
      }

      expect(sql(nextSql)).toContain(
        '(COALESCE(j.published_at, j.created_at), j.created_at, j.id) < (COALESCE(cur.published_at, cur.created_at), cur.created_at, cur.id)',
      );
      expect(sql(nextSql)).toContain(
        'ORDER BY COALESCE(j.published_at, j.created_at) DESC, j.created_at DESC, j.id DESC',
      );

      expect(sql(prevSql)).toContain(
        '(COALESCE(j.published_at, j.created_at), j.created_at, j.id) > (COALESCE(cur.published_at, cur.created_at), cur.created_at, cur.id)',
      );
      expect(sql(prevSql)).toContain(
        'ORDER BY COALESCE(j.published_at, j.created_at) ASC, j.created_at ASC, j.id ASC',
      );

      expect(nextParams).toEqual([20, 'ES']);
      expect(prevParams).toEqual([20, 'ES']);
    });

    it('AC-2: getOfficialNeighbours returns { prev: null, next: null } when no neighbours exist', async () => {
      (Query.raw as Mock)
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] });

      const neighbours = await repository.getOfficialNeighbours(
        { id: 20, published_at: null, created_at: new Date('2026-12-09T10:00:00.000Z') },
        'EN',
      );

      expect(neighbours).toEqual({ prev: null, next: null });
    });

    it('AC-3: countSitemapOfficialJournals enforces LISTED_OFFICIAL_JOURNAL_PREDICATE and visibleAccountSql', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({ rows: [{ count: 6 }] });

      const count = await repository.countSitemapOfficialJournals();

      expect(count).toBe(6);
      const [query] = (Query.raw as Mock).mock.calls[0] as [string];
      const normalized = sql(query);
      expect(normalized).toContain(`FROM ${TABLES_ENUM.JOURNALS} j`);
      expect(normalized).toContain(`INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id`);
      expect(normalized).toContain(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE);
      expect(normalized).toContain(sql(visibleAccountSql('u')));
    });

    it('AC-3: getSitemapOfficialJournals enforces LISTED_OFFICIAL_JOURNAL_PREDICATE and visibleAccountSql, paginates with LIMIT/OFFSET, and maps rows', async () => {
      (Query.raw as Mock).mockResolvedValueOnce({
        rows: [
          {
            slug: 'platform-launch',
            category_slug: 'news',
            updated_at: '2026-12-14T10:00:00.000Z',
            cover_image: 'users/pub-1/journals/launch/cover.webp',
          },
          {
            slug: 'text-only-update',
            category_slug: 'guides',
            updated_at: '2026-12-13T10:00:00.000Z',
            cover_image: undefined,
          },
        ],
      });

      const rows = await repository.getSitemapOfficialJournals(2000, 4000);

      expect(rows).toEqual([
        {
          slug: 'platform-launch',
          category_slug: 'news',
          updated_at: '2026-12-14T10:00:00.000Z',
          cover_image: 'users/pub-1/journals/launch/cover.webp',
        },
        {
          slug: 'text-only-update',
          category_slug: 'guides',
          updated_at: '2026-12-13T10:00:00.000Z',
          cover_image: null,
        },
      ]);

      const [query, params] = (Query.raw as Mock).mock.calls[0] as [string, unknown[]];
      const normalized = sql(query);
      expect(normalized).toContain(JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE);
      expect(normalized).toContain(sql(visibleAccountSql('u')));
      expect(normalized).toContain('ORDER BY j.id ASC LIMIT $1 OFFSET $2');
      expect(params).toEqual([2000, 4000]);
    });

    it('AC-3: findPublicBySlug selects artistShareReadySql as u_is_share_ready and maps author.is_share_ready and categories[].type', async () => {
      (Query.raw as Mock)
        .mockResolvedValueOnce({
          rows: [
            {
              id: 55,
              user_id: 1,
              title: 'Official Note',
              slug: 'official-note',
              content: DOC,
              cover_image: null,
              is_official: true,
              is_active: true,
              published_at: new Date('2026-12-16T10:00:00.000Z'),
              seo_title: null,
              seo_description: null,
              created_at: new Date('2026-12-16T10:00:00.000Z'),
              updated_at: new Date('2026-12-16T10:00:00.000Z'),
              u_id: 1,
              username: 'founder',
              name: 'Alex',
              surname: 'Rivera',
              avatar: null,
              profession: 'Creative Director',
              u_is_share_ready: false,
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              journal_id: 55,
              id: 99,
              name: 'A11STUDIO',
              slug: 'a11studio',
              type: 'JOURNAL',
            },
          ],
        });

      const result = await repository.findPublicBySlug('official-note', 'EN', {
        includeInactive: false,
      });

      const [journalSql] = (Query.raw as Mock).mock.calls[0] as [string];
      expect(sql(journalSql)).toContain(sql(`${artistShareReadySql('u.id')} AS u_is_share_ready`));

      const [catSql] = (Query.raw as Mock).mock.calls[1] as [string];
      expect(sql(catSql)).toContain('c.type');

      expect(result?.author.is_share_ready).toBe(false);
      expect(result?.categories).toEqual([
        { id: 99, name: 'A11STUDIO', slug: 'a11studio', type: 'JOURNAL' },
      ]);
    });

    it('AC-3: findPage projects artistShareReadySql as u_is_share_ready for official journal listings', async () => {
      await repository.findPage({
        lang: 'EN',
        isOfficial: true,
        includeInactive: false,
        visibleAccountsOnly: true,
        pagination: { paginated: true, page: 1, per_page: 10 },
      });

      const rawSelectArg = queryBuilder.rawSelect.mock.calls[0]?.[0] as string;
      expect(sql(rawSelectArg)).toContain(sql(`${artistShareReadySql('users.id')} AS u_is_share_ready`));
    });
  });
});
