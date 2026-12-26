import { RequestService } from 'src/common/services/request.service';
import { listedEntitySql, portfolioHasVisibleMediaSql, publicPortfolioSql } from 'src/common/utils/public-entity';
import { artistShareReadySql } from '@repo/common-lib/utils/artist-share-ready';
import { PortfolioRepository } from '../portfolio.repository';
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

/** The emptiness rule as the query builder (table name `portfolios`) and the raw SQL (`p`) embed it. */
const RULE_QB = flat(portfolioHasVisibleMediaSql('portfolios'));
const RULE_P = flat(portfolioHasVisibleMediaSql('p'));

type Statement = { sql: string; values: unknown[] };
const statements = (): Statement[] =>
  mockDbQuery.mock.calls.map(([sql, values]) => ({ sql: flat(String(sql)), values: (values as unknown[]) ?? [] }));

/** `(rule) = $n` with `$n` bound to `true`: the has-media WHERE as `.where(expr, '=', true)` emits it. */
const hasMediaWhere = ({ sql, values }: Statement) => {
  const match = sql.match(new RegExp(`\\(${escape(RULE_QB)}\\) = \\$(\\d+)`));
  return Boolean(match) && values[Number(match![1]) - 1] === true;
};

/** The statement with the emptiness rule removed, so what is left can be checked for stray media.* filters. */
const withoutRule = (sql: string) => sql.split(RULE_QB).join('<RULE>');
const whereOf = (sql: string) => sql.slice(sql.search(/\bWHERE\b/));

const repo = (userId = 7) =>
  new PortfolioRepository({ pagination: null, language: 'en', user: { id: userId } } as unknown as RequestService);

beforeEach(() => {
  mockDbQuery.mockReset().mockResolvedValue({ rows: [] });
});

describe('PortfolioRepository — empty portfolios are never public', () => {
  describe('predicates', () => {
    it('AC-6/D4: PUBLIC_PORTFOLIO_PREDICATE = publicPortfolioSql(p) (incl. has-media) AND share-ready', () => {
      const predicate = flat(PortfolioRepository.PUBLIC_PORTFOLIO_PREDICATE);
      expect(predicate).toBe(flat(`${publicPortfolioSql('p')} AND ${artistShareReadySql('p.user_id')}`));
      expect(predicate).toContain(RULE_P);
    });

    it('AC-9/D4: LISTED_PORTFOLIO_PREDICATE = the visitor pair AND the has-media helper', () => {
      expect(flat(PortfolioRepository.LISTED_PORTFOLIO_PREDICATE)).toBe(
        flat(`${listedEntitySql('p')} AND ${portfolioHasVisibleMediaSql('p')}`),
      );
    });
  });

  describe('public slug read vs owner slug read', () => {
    it('AC-2: getPublicBySlug adds the has-media WHERE (bound to true) and keeps media filters in the JOIN ON', async () => {
      await repo().getPublicBySlug('dusk', 7);
      const [stmt] = statements();
      expect(hasMediaWhere(stmt)).toBe(true);
      expect(stmt.sql).toMatch(
        /LEFT JOIN media ON media\.id = portfolio_media\.media_id AND media\.thumbnail IS NOT NULL AND media\.requested_to_delete_at IS NULL AND media\.blocked_at IS NULL AND media\.is_active = true/,
      );
      // Outside the rule's own EXISTS, the WHERE never filters on media.* (that would drop the row).
      expect(whereOf(withoutRule(stmt.sql))).not.toMatch(/\bmedia\./);
      expect(stmt.values).toEqual(expect.arrayContaining(['dusk', 7, true]));
    });

    it('AC-2: getPublicBySlug returns null when the database finds no non-empty portfolio', async () => {
      expect(await repo().getPublicBySlug('dusk', 7)).toBeNull();
    });

    it('AC-13: getBySlugForOwner has no emptiness rule and keeps switched-off media (no is_active in the ON)', async () => {
      mockDbQuery.mockResolvedValue({
        rows: [{ id: 3, slug: 'dusk', title: 'Dusk', user_id: 7, u_id: 7, username: 'ana', m_id: null }],
      });
      const portfolio = await repo().getBySlugForOwner('dusk', 7);
      const [stmt] = statements();
      expect(stmt.sql).not.toContain('hv_pm');
      expect(stmt.sql).not.toContain('hv_pc');
      expect(stmt.sql).not.toMatch(/media\.is_active = true/);
      expect(stmt.sql).toMatch(/LEFT JOIN media ON .*media\.requested_to_delete_at IS NULL AND media\.blocked_at IS NULL/);
      expect(whereOf(stmt.sql)).not.toMatch(/\bmedia\./);
      expect(portfolio).toMatchObject({ id: 3, slug: 'dusk', media: [] });
    });
  });

  describe('public lists vs owner list', () => {
    it('AC-1/AC-7: public getAll (single artist) applies the has-media WHERE', async () => {
      await repo().getAll({ user_id: 7, is_active: true, blocked: false } as never);
      const [stmt] = statements();
      expect(hasMediaWhere(stmt)).toBe(true);
    });

    it('AC-7: public getAll across artists, paginated: the count and the page both apply the rule (totals match rows)', async () => {
      mockDbQuery.mockImplementation(async (sql: string) =>
        /SELECT count\(/i.test(sql) ? { rows: [{ count: '0' }] } : { rows: [] },
      );
      await repo().getAll({ paginated: true, is_active: true, blocked: false } as never, { visibleAccountsOnly: true });
      const all = statements();
      expect(all).toHaveLength(2);
      expect(all[0].sql).toMatch(/^SELECT count\(portfolios\.\*\)/);
      for (const stmt of all) expect(hasMediaWhere(stmt)).toBe(true);
    });

    it('AC-7: the canSeeHidden branch (no visitor filters) still applies the rule', async () => {
      await repo().getAll({ user_id: 7 } as never);
      expect(hasMediaWhere(statements()[0])).toBe(true);
    });

    it('AC-11: getAllForOwner selects has_visible_media from the same helper and does not filter on it', async () => {
      mockDbQuery.mockResolvedValue({
        rows: [
          { id: 1, slug: 'a', user_id: 7, u_id: 7, username: 'ana', has_visible_media: true },
          { id: 2, slug: 'b', user_id: 7, u_id: 7, username: 'ana', has_visible_media: false },
        ],
      });
      const result = await repo().getAllForOwner(7, {});
      const [stmt] = statements();
      expect(stmt.sql).toContain(`(${RULE_QB}) AS has_visible_media`);
      expect(hasMediaWhere(stmt)).toBe(false);
      // The only occurrence of the rule is the selected column.
      expect(stmt.sql.split(RULE_QB)).toHaveLength(2);
      expect(result.map(({ id, has_visible_media }) => ({ id, has_visible_media }))).toEqual([
        { id: 1, has_visible_media: true },
        { id: 2, has_visible_media: false },
      ]);
    });

    it('AC-11: getAllForOwner keeps inactive and blocked portfolios (no visitor filters are forced)', async () => {
      await repo().getAllForOwner(7, {});
      const where = whereOf(statements()[0].sql);
      expect(where).not.toMatch(/portfolios\.is_active/);
      expect(where).not.toMatch(/portfolios\.blocked_at/);
    });

    it('AC-11: a user_id in the filters cannot retarget getAllForOwner', async () => {
      await repo().getAllForOwner(7, { user_id: 99 } as never);
      const { sql, values } = statements()[0];
      const match = sql.match(/portfolios\.user_id = \$(\d+)/);
      expect(match).not.toBeNull();
      expect(values[Number(match![1]) - 1]).toBe(7);
      expect(values).not.toContain(99);
    });
  });

  describe('neighbours', () => {
    it('AC-4: both neighbour queries apply the has-media WHERE and keep the (position ASC, id DESC) keyset', async () => {
      await repo().getNeighbours({ id: 50, user_id: 7, position: 10 });
      const all = statements();
      expect(all).toHaveLength(2);
      for (const stmt of all) {
        expect(hasMediaWhere(stmt)).toBe(true);
        expect(stmt.sql).toMatch(/portfolios\.is_active = \$\d+/);
        expect(stmt.sql).toMatch(/portfolios\.blocked_at IS NULL/);
      }
      const orders = all.map(({ sql }) => sql.slice(sql.indexOf('ORDER BY')));
      expect(orders).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/^ORDER BY portfolios\.position ASC, ?portfolios\.id DESC LIMIT 1$/),
          expect.stringMatching(/^ORDER BY portfolios\.position DESC, ?portfolios\.id ASC LIMIT 1$/),
        ]),
      );
    });
  });

  describe('SEO state (uncached)', () => {
    it('AC-5: getPublicStateBySlug returns null for a missing, blocked or empty portfolio (no row)', async () => {
      expect(await repo().getPublicStateBySlug('dusk', 7)).toBeNull();
      const [stmt] = statements();
      expect(stmt.sql).toContain(`AND ${RULE_P}`);
      expect(stmt.sql).toMatch(/p\.blocked_at IS NULL/);
      expect(stmt.sql).toContain(`SELECT (${flat(PortfolioRepository.PUBLIC_PORTFOLIO_PREDICATE)}) AS is_public`);
      expect(stmt.values).toEqual(['dusk', 7]);
    });

    it('AC-5: getPublicStateBySlug maps is_public from the fresh row', async () => {
      mockDbQuery.mockResolvedValueOnce({ rows: [{ is_public: false }] });
      expect(await repo().getPublicStateBySlug('dusk', 7)).toEqual({ is_public: false });
      mockDbQuery.mockResolvedValueOnce({ rows: [{ is_public: true }] });
      expect(await repo().getPublicStateBySlug('dusk', 7)).toEqual({ is_public: true });
    });
  });

  describe('sitemap, IndexNow, milestones', () => {
    it('AC-6: getSitemapPortfolios and countSitemapPortfolios filter on PUBLIC_PORTFOLIO_PREDICATE', async () => {
      await repo().getSitemapPortfolios(10, 0, 5);
      await repo().countSitemapPortfolios();
      for (const { sql } of statements()) {
        expect(sql).toContain(`WHERE ${flat(PortfolioRepository.PUBLIC_PORTFOLIO_PREDICATE)}`);
        expect(sql).toContain(RULE_P);
      }
    });

    it('AC-6: IndexNow changedPathsSince filters portfolios on the predicate that carries the rule', async () => {
      await new IndexNowRepository().changedPathsSince(new Date('2026-01-01'), 50);
      const sql = statements().map((s) => s.sql).join('\n');
      expect(sql).toContain(flat(PortfolioRepository.PUBLIC_PORTFOLIO_PREDICATE));
    });

    it('AC-9: the first_portfolio_published milestone check uses LISTED_PORTFOLIO_PREDICATE (non-empty only)', async () => {
      await new UserMilestonesRepository().recordFirstPortfolioPublished(7, 3);
      const [stmt] = statements();
      expect(stmt.sql).toContain(`AND ${flat(PortfolioRepository.LISTED_PORTFOLIO_PREDICATE)}`);
      expect(stmt.sql).toContain(RULE_P);
    });
  });
});
