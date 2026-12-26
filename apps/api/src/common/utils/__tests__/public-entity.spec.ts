import {
  collectionHasVisibleMediaSql,
  portfolioHasVisibleMediaSql,
  publicCollectionSql,
  publicPortfolioSql,
  visibleMediaSql,
} from '../public-entity';
import {
  artistShareReadySql,
  isArtistShareReady,
  PUBLIC_PROFILE_ROLE_NAMES,
  visibleAccountSql,
  type ArtistShareReadyInput,
} from '@repo/common-lib/utils/artist-share-ready';

/** Whitespace-insensitive view of a SQL fragment. */
const flat = (sql: string) => sql.replace(/\s+/g, ' ').trim();

/** The four D1 conditions on a media alias. */
const d1 = (alias: string) => [
  `${alias}.thumbnail IS NOT NULL`,
  `${alias}.requested_to_delete_at IS NULL`,
  `${alias}.blocked_at IS NULL`,
  `${alias}.is_active = true`,
];

/** Index of the matching `)` for the `(` at `open`. */
const closing = (sql: string, open: number) => {
  let depth = 0;
  for (let i = open; i < sql.length; i++) {
    if (sql[i] === '(') depth++;
    if (sql[i] === ')' && --depth === 0) return i;
  }
  return -1;
};

describe('visible-media SQL helpers (the single emptiness rule)', () => {
  it('D1: visibleMediaSql has exactly the four public media conditions on the given alias', () => {
    const sql = flat(visibleMediaSql('mx'));
    for (const condition of d1('mx')) expect(sql).toContain(condition);
    // Nothing else is required of a media item (no OR that could widen it).
    expect(sql).not.toMatch(/\bOR\b/);
    expect(sql.split(' AND ')).toHaveLength(4);
  });

  it('D1/D4: collectionHasVisibleMediaSql is an EXISTS over collection_media ⨝ media with the D1 conditions, correlated to the alias', () => {
    const sql = flat(collectionHasVisibleMediaSql('cx'));
    expect(sql.startsWith('EXISTS (')).toBe(true);
    expect(sql).toMatch(/FROM collection_media hv_cm INNER JOIN media hv_cm_m ON hv_cm_m\.id = hv_cm\.media_id/);
    expect(sql).toContain('hv_cm.collection_id = cx.id');
    for (const condition of d1('hv_cm_m')) expect(sql).toContain(condition);
  });

  it('D2: portfolioHasVisibleMediaSql = (direct portfolio_media EXISTS) OR (portfolio_collection ⨝ collection_media EXISTS), parenthesised', () => {
    const sql = flat(portfolioHasVisibleMediaSql('px'));
    // Wrapped as one unit, so it can be AND-ed without the OR leaking out.
    expect(sql[0]).toBe('(');
    expect(closing(sql, 0)).toBe(sql.length - 1);

    const [direct, viaCollection] = sql.slice(1, -1).split(/\)\s*OR\s*EXISTS/);
    expect(viaCollection).toBeDefined();

    expect(direct).toMatch(/FROM portfolio_media hv_pm INNER JOIN media hv_pm_m ON hv_pm_m\.id = hv_pm\.media_id/);
    expect(direct).toContain('hv_pm.portfolio_id = px.id');
    for (const condition of d1('hv_pm_m')) expect(direct).toContain(condition);

    expect(viaCollection).toMatch(/FROM portfolio_collection hv_pc/);
    expect(viaCollection).toMatch(/INNER JOIN collection_media hv_pc_cm ON hv_pc_cm\.collection_id = hv_pc\.collection_id/);
    expect(viaCollection).toMatch(/INNER JOIN media hv_pc_m ON hv_pc_m\.id = hv_pc_cm\.media_id/);
    expect(viaCollection).toContain('hv_pc.portfolio_id = px.id');
    for (const condition of d1('hv_pc_m')) expect(viaCollection).toContain(condition);
  });

  it('D4/collision: the helpers only use reserved hv_* inner aliases, none of the outer aliases (p, c, m, cm, pm, sr_*)', () => {
    for (const sql of [
      collectionHasVisibleMediaSql('outer_alias'),
      portfolioHasVisibleMediaSql('outer_alias'),
    ]) {
      const aliases = [...flat(sql).matchAll(/\b(?:FROM|JOIN) \w+ (\w+)/g)].map(([, a]) => a);
      expect(aliases.length).toBeGreaterThan(0);
      for (const alias of aliases) expect(alias).toMatch(/^hv_/);
    }
  });

  it('D4: publicPortfolioSql / publicCollectionSql = not blocked, active, indexable AND the has-media helper', () => {
    const portfolio = flat(publicPortfolioSql('p'));
    for (const c of ['p.blocked_at IS NULL', 'p.is_active = true', 'p.is_indexable = true']) {
      expect(portfolio).toContain(c);
    }
    expect(portfolio).toContain(`AND ${flat(portfolioHasVisibleMediaSql('p'))}`);

    const collection = flat(publicCollectionSql('c'));
    for (const c of ['c.blocked_at IS NULL', 'c.is_active = true', 'c.is_indexable = true']) {
      expect(collection).toContain(c);
    }
    expect(collection).toContain(`AND ${flat(collectionHasVisibleMediaSql('c'))}`);
  });
});

describe('share-ready (amended Q1: a public portfolio OR a public collection, each non-empty)', () => {
  const filled = { name: 'Ana', profession: 'Photographer' };

  it('AC-1 / Q1: isArtistShareReady needs a public portfolio or a public collection and does not require an address', () => {
    expect(isArtistShareReady({ ...filled, has_public_portfolio: false, has_public_collection: false })).toBe(false);
    expect(isArtistShareReady({ ...filled, has_public_portfolio: true, has_public_collection: false })).toBe(true);
    expect(isArtistShareReady({ ...filled, has_public_portfolio: false, has_public_collection: true })).toBe(true);

    // Compile-time check: ArtistShareReadyInput must not include city or state.
    type HasAddressKeys = Extract<keyof ArtistShareReadyInput, 'city' | 'state'>;
    const noAddressKeys: [HasAddressKeys] extends [never] ? true : false = true;
    expect(noAddressKeys).toBe(true);
  });

  it('AC-1 / Q1: the identity half (name and profession) is still required with published work', () => {
    expect(isArtistShareReady({ ...filled, name: ' ', has_public_portfolio: true, has_public_collection: true })).toBe(false);
    expect(isArtistShareReady({ ...filled, name: null, has_public_portfolio: true, has_public_collection: true })).toBe(false);
    expect(isArtistShareReady({ ...filled, profession: ' ', has_public_portfolio: true, has_public_collection: true })).toBe(false);
    expect(isArtistShareReady({ ...filled, profession: undefined, has_public_portfolio: true, has_public_collection: true })).toBe(false);
  });

  it('AC-2 / Q1: artistShareReadySql requires visible public-role user, name, profession, and publicPortfolioSql OR publicCollectionSql without querying addresses', () => {
    const sql = flat(artistShareReadySql('x.user_id'));
    expect(sql).toContain('sr_u.id = x.user_id');
    expect(sql).toContain(
      `sr_r.name IN (${PUBLIC_PROFILE_ROLE_NAMES.map((role) => `'${role}'`).join(', ')})`,
    );
    expect(sql).toContain(flat(visibleAccountSql('sr_u')));
    expect(sql).toContain("BTRIM(COALESCE(sr_u.name, '')) <> ''");
    expect(sql).toContain("BTRIM(COALESCE(sr_u.profession, '')) <> ''");
    expect(sql).toContain(
      `EXISTS ( SELECT 1 FROM portfolios sr_p WHERE sr_p.user_id = sr_u.id AND ${flat(publicPortfolioSql('sr_p'))} )`,
    );
    expect(sql).toMatch(
      new RegExp(
        `\\) OR EXISTS \\( SELECT 1 FROM collections sr_c WHERE sr_c\\.user_id = sr_u\\.id AND ${flat(
          publicCollectionSql('sr_c'),
        ).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\)`,
      ),
    );
    // So an empty portfolio (no visible media) can never make an artist share-ready.
    expect(sql).toContain('hv_pm.portfolio_id = sr_p.id');
    expect(sql).toContain('hv_cm.collection_id = sr_c.id');
    // Locality is no longer required for share-ready.
    expect(sql).not.toContain('addresses');
    expect(sql).not.toContain('sr_a');
  });
});
