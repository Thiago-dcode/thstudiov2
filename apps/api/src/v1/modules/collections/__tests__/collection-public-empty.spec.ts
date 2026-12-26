import { RequestService } from 'src/common/services/request.service';
import { collectionHasVisibleMediaSql, listedEntitySql, publicCollectionSql } from 'src/common/utils/public-entity';
import { artistShareReadySql } from '@repo/common-lib/utils/artist-share-ready';
import { CollectionRepository } from '../collection.repository';
import { IndexNowRepository } from '../../indexnow/indexnow.repository';
import { UserMilestonesRepository } from '../../user-milestones/user-milestones.repository';

/** The database client is the only mock: every statement the real QueryBuilder / Query.raw emits lands here. */
const mockDbQuery = vi.fn();
vi.mock('../../../../../../../packages/database/src/lib/client', async () => ({
  ...(await vi.importActual<object>('../../../../../../../packages/database/src/lib/client')),
  getClient: () => ({
    config: { client: 'postgres', settings: {} },
    query: (...args: unknown[]) => mockDbQuery(...args),
  }),
}));

const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const RULE_QB = flat(collectionHasVisibleMediaSql('collections'));
const RULE_C = flat(collectionHasVisibleMediaSql('c'));
const D1_ON =
  'media.thumbnail IS NOT NULL AND media.requested_to_delete_at IS NULL AND media.blocked_at IS NULL AND media.is_active = true';

type Statement = { sql: string; values: unknown[] };
const statements = (): Statement[] =>
  mockDbQuery.mock.calls.map(([sql, values]) => ({ sql: flat(String(sql)), values: (values as unknown[]) ?? [] }));

const hasMediaWhere = ({ sql, values }: Statement) => {
  const match = sql.match(new RegExp(`\\(${escape(RULE_QB)}\\) = \\$(\\d+)`));
  return Boolean(match) && values[Number(match![1]) - 1] === true;
};
const withoutRule = (sql: string) => sql.split(RULE_QB).join('<RULE>');
const whereOf = (sql: string) => sql.slice(sql.search(/\bWHERE\b/));
const orderOf = (sql: string) => sql.slice(sql.indexOf('ORDER BY')).replace(/ LIMIT .*$/, '');

const repo = () =>
  new CollectionRepository({ pagination: null, language: 'en', user: { id: 7 } } as unknown as RequestService);

const baseRow = (id: number, extra: Record<string, unknown> = {}) => ({
  id,
  slug: `c${id}`,
  title: `C${id}`,
  user_id: 7,
  position: 999,
  ...extra,
});

beforeEach(() => {
  mockDbQuery.mockReset().mockResolvedValue({ rows: [] });
});

describe('CollectionRepository — empty collections are never public', () => {
  describe('predicates', () => {
    it('AC-6/D4: PUBLIC_COLLECTION_PREDICATE = publicCollectionSql(c) (incl. has-media) AND share-ready', () => {
      const predicate = flat(CollectionRepository.PUBLIC_COLLECTION_PREDICATE);
      expect(predicate).toBe(flat(`${publicCollectionSql('c')} AND ${artistShareReadySql('c.user_id')}`));
      expect(predicate).toContain(RULE_C);
    });

    it('AC-9/D4: LISTED_COLLECTION_PREDICATE = the visitor pair AND the has-media helper', () => {
      expect(flat(CollectionRepository.LISTED_COLLECTION_PREDICATE)).toBe(
        flat(`${listedEntitySql('c')} AND ${collectionHasVisibleMediaSql('c')}`),
      );
    });
  });

  describe('public slug read vs owner slug read (D6)', () => {
    it('AC-3: getPublicBySlug: has-media WHERE, D1 media filters in the JOIN ON, none on media.* in WHERE', async () => {
      await repo().getPublicBySlug('dusk', 7);
      const [stmt] = statements();
      expect(hasMediaWhere(stmt)).toBe(true);
      expect(stmt.sql).toContain(`LEFT JOIN media ON media.id = collection_media.media_id AND ${D1_ON}`);
      expect(whereOf(withoutRule(stmt.sql))).not.toMatch(/\bmedia\./);
    });

    it('AC-3: getPublicBySlug returns null when the database finds no non-empty collection', async () => {
      expect(await repo().getPublicBySlug('dusk', 7)).toBeNull();
    });

    it('AC-14: getBySlugForOwner: no emptiness rule, ON keeps switched-off media but never deleted or blocked ones', async () => {
      mockDbQuery.mockResolvedValue({ rows: [baseRow(4, { m_id: null })] });
      const collection = await repo().getBySlugForOwner('dusk', 7);
      const [stmt] = statements();
      expect(stmt.sql).not.toContain('hv_cm');
      expect(stmt.sql).toMatch(
        /LEFT JOIN media ON media\.id = collection_media\.media_id AND media\.thumbnail IS NOT NULL AND media\.requested_to_delete_at IS NULL AND media\.blocked_at IS NULL(?! AND media\.is_active)/,
      );
      expect(whereOf(stmt.sql)).not.toMatch(/\bmedia\./);
      expect(collection).toMatchObject({ id: 4, media: [] });
    });

    it('AC-14: getBySlugForOwner maps switched-off media with is_active false', async () => {
      mockDbQuery.mockResolvedValue({
        rows: [baseRow(4, { m_id: 11, m_is_active: false, cm_position: 0 })],
      });
      const collection = await repo().getBySlugForOwner('dusk', 7);
      expect(collection?.media.map(({ id, is_active }) => ({ id, is_active }))).toEqual([{ id: 11, is_active: false }]);
    });
  });

  describe('public lists', () => {
    it('AC-3/AC-7: unpaginated public getAll applies the has-media WHERE', async () => {
      await repo().getAll({ user_id: 7, is_active: true, blocked: false } as never);
      expect(hasMediaWhere(statements()[0])).toBe(true);
    });

    it('AC-7: paginated getAll: phase 1 (count + page) applies the rule, so totals match and no page comes back short', async () => {
      mockDbQuery.mockImplementation(async (sql: string) => {
        if (/SELECT count\(/i.test(sql)) return { rows: [{ count: '2' }] };
        if (!/LEFT JOIN collection_media/.test(sql)) return { rows: [baseRow(5), baseRow(4)] };
        return { rows: [] };
      });
      await repo().getAll({ paginated: true, per_page: 2, is_active: true, blocked: false } as never, {
        visibleAccountsOnly: true,
      });
      const [count, page] = statements();
      expect(count.sql).toMatch(/^SELECT count\(collections\.\*\)/);
      expect(hasMediaWhere(count)).toBe(true);
      expect(hasMediaWhere(page)).toBe(true);
      // Phase 1 has no media join: the rule is the only thing that knows about media.
      expect(withoutRule(page.sql)).not.toMatch(/JOIN media/);
    });
  });

  describe('owner list (AC-12)', () => {
    it('AC-12: unpaginated getAllForOwner selects has_visible_media, does not filter on it, media filters in the ON', async () => {
      mockDbQuery.mockResolvedValue({
        rows: [
          baseRow(5, { has_visible_media: true, m_id: 27, thumbnail: 't.jpg', cm_position: 0 }),
          baseRow(4, { has_visible_media: false, m_id: null }),
        ],
      });
      const result = await repo().getAllForOwner(7, {});
      const [stmt] = statements();
      expect(stmt.sql).toContain(`(${RULE_QB}) AS has_visible_media`);
      expect(hasMediaWhere(stmt)).toBe(false);
      expect(stmt.sql.split(RULE_QB)).toHaveLength(2);
      expect(stmt.sql).toContain(`LEFT JOIN media ON media.id = collection_media.media_id AND ${D1_ON}`);
      expect(whereOf(withoutRule(stmt.sql))).not.toMatch(/\bmedia\./);
      expect(whereOf(stmt.sql)).not.toMatch(/collections\.is_active|collections\.blocked_at/);
      expect(result.map(({ id, has_visible_media, media }) => ({ id, has_visible_media, n: media.length }))).toEqual([
        { id: 5, has_visible_media: true, n: 1 },
        { id: 4, has_visible_media: false, n: 0 },
      ]);
    });

    it('AC-12: a user_id in the filters cannot retarget getAllForOwner', async () => {
      await repo().getAllForOwner(7, { user_id: 99 } as never);
      const { sql, values } = statements()[0];
      const match = sql.match(/collections\.user_id = \$(\d+)/);
      expect(match).not.toBeNull();
      expect(values[Number(match![1]) - 1]).toBe(7);
      expect(values).not.toContain(99);
    });

    it('AC-12: the owner filters (is_active, blocked, is_highlight) are still honoured', async () => {
      await repo().getAllForOwner(7, { is_active: true, blocked: false, is_highlight: true } as never);
      const { sql } = statements()[0];
      expect(sql).toMatch(/collections\.is_active = \$\d+/);
      expect(sql).toMatch(/collections\.blocked_at IS NULL/);
      expect(sql).toMatch(/collections\.is_highlight = \$\d+/);
    });

    it('AC-12: paginated getAllForOwner: phase 1 has no emptiness rule, phase 2 keeps phase 1 order and empty rows', async () => {
      mockDbQuery.mockImplementation(async (sql: string) => {
        if (/SELECT count\(/i.test(sql)) return { rows: [{ count: '2' }] };
        if (!/LEFT JOIN collection_media/.test(sql)) return { rows: [baseRow(5), baseRow(4)] };
        return {
          rows: [
            baseRow(5, { has_visible_media: true, m_id: 27, cm_position: 0 }),
            baseRow(4, { has_visible_media: false, m_id: null }),
          ],
        };
      });
      const result = await repo().getAllForOwner(7, { paginated: true, per_page: 2 } as never);
      const [count, page, media] = statements();
      for (const stmt of [count, page]) expect(stmt.sql).not.toContain('hv_cm');
      expect(media.sql).toContain(`(${RULE_QB}) AS has_visible_media`);
      expect(media.sql).toContain(`LEFT JOIN media ON media.id = collection_media.media_id AND ${D1_ON}`);
      // Phase 2's order starts with phase 1's (position ASC, id DESC, created_at DESC).
      const p1 = orderOf(page.sql).replace('ORDER BY ', '').split(/,\s*/);
      const p2 = orderOf(media.sql).replace('ORDER BY ', '').split(/,\s*/);
      expect(p2.slice(0, p1.length).map((t) => t.replace('collections.', ''))).toEqual(
        p1.map((t) => t.replace('collections.', '')),
      );
      expect(result.map(({ id, has_visible_media }) => ({ id, has_visible_media }))).toEqual([
        { id: 5, has_visible_media: true },
        { id: 4, has_visible_media: false },
      ]);
    });
  });

  describe('portfolio collections', () => {
    it('AC-10: the public portfolio page read (getPortfolioCollections) still drops a collection with no visible media', async () => {
      await repo().getPortfolioCollections(1);
      const [stmt] = statements();
      // media filters in WHERE over the LEFT JOIN: an attached collection with no visible media yields no row.
      expect(whereOf(stmt.sql)).toMatch(/media\.thumbnail IS NOT NULL/);
      expect(whereOf(stmt.sql)).toMatch(/media\.is_active = \$\d+/);
    });

    it('AC-13: getPortfolioCollectionsForOwner returns attached collections with no visible media (filters in the ON)', async () => {
      mockDbQuery.mockResolvedValue({ rows: [baseRow(3, { m_id: null, pc_position: 0 })] });
      const collections = await repo().getPortfolioCollectionsForOwner(1);
      const [stmt] = statements();
      expect(stmt.sql).toMatch(/INNER JOIN portfolio_collection ON portfolio_collection\.collection_id = collections\.id/);
      expect(stmt.sql).toMatch(/LEFT JOIN media ON media\.id = collection_media\.media_id AND media\.thumbnail IS NOT NULL/);
      expect(whereOf(stmt.sql)).not.toMatch(/\bmedia\./);
      expect(collections).toEqual([expect.objectContaining({ id: 3, media: [] })]);
    });
  });

  describe('neighbours, SEO state, sitemap, IndexNow, milestones', () => {
    it('AC-4: collection neighbours use LISTED_COLLECTION_PREDICATE (which carries the rule)', async () => {
      await repo().getNeighbours(4);
      const all = statements();
      expect(all).toHaveLength(2);
      for (const { sql } of all) expect(sql).toContain(RULE_C);
    });

    it('AC-5: getPublicStateBySlug: null for missing, blocked or empty; is_public from the fresh row', async () => {
      expect(await repo().getPublicStateBySlug('dusk', 7)).toBeNull();
      const [stmt] = statements();
      expect(stmt.sql).toContain(`AND ${RULE_C}`);
      expect(stmt.sql).toMatch(/c\.blocked_at IS NULL/);
      expect(stmt.sql).toContain(`SELECT (${flat(CollectionRepository.PUBLIC_COLLECTION_PREDICATE)}) AS is_public`);
      mockDbQuery.mockResolvedValueOnce({ rows: [{ is_public: false }] });
      expect(await repo().getPublicStateBySlug('dusk', 7)).toEqual({ is_public: false });
    });

    it('AC-6: getSitemapCollections / countSitemapCollections filter on PUBLIC_COLLECTION_PREDICATE', async () => {
      await repo().getSitemapCollections(10, 0, 5);
      await repo().countSitemapCollections();
      for (const { sql } of statements()) {
        expect(sql).toContain(`WHERE ${flat(CollectionRepository.PUBLIC_COLLECTION_PREDICATE)}`);
      }
    });

    it('AC-6: IndexNow changedPathsSince filters collections on the predicate that carries the rule', async () => {
      await new IndexNowRepository().changedPathsSince(new Date('2026-01-01'), 50);
      expect(statements()[0].sql).toContain(flat(CollectionRepository.PUBLIC_COLLECTION_PREDICATE));
    });

    it('AC-9: the first_collection_created milestone check uses LISTED_COLLECTION_PREDICATE (non-empty only)', async () => {
      await new UserMilestonesRepository().recordFirstCollectionCreated(7, 4);
      expect(statements()[0].sql).toContain(`AND ${flat(CollectionRepository.LISTED_COLLECTION_PREDICATE)}`);
    });
  });
});
