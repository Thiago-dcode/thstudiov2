import { TABLES_ENUM } from '../constants/enums';
import { publicCollectionSql, publicPortfolioSql } from './visible-media-sql';

/**
 * Whether an artist profile is complete enough to be shared and indexed as a real artist page.
 *
 * All four signals are required (strict AND; the published-work signal is a public portfolio OR a
 * public collection, each non-empty): a share card or a search result built from a profile
 * that is still being filled in reads as a finished portfolio and cannot be un-cached once a
 * messenger or crawler has seen it. The same predicate gates the sitemap enumeration, so discovery
 * and per-page robots can never disagree.
 */
export type ArtistShareReadyInput = {
  name?: string | null;
  profession?: string | null;
  city?: string | null;
  state?: string | null;
  /**
   * At least one portfolio that is active, indexable, not blocked and has visible media
   * (`publicPortfolioSql`): an empty portfolio is a 404, so it can't make an artist public.
   */
  has_public_portfolio: boolean;
  /** At least one collection that is public by the same rule (`publicCollectionSql`). */
  has_public_collection: boolean;
};

const isFilled = (value?: string | null): boolean => Boolean(value?.trim());

export function isArtistShareReady(input: ArtistShareReadyInput): boolean {
  return (
    // Published work: one public portfolio or one public collection is enough.
    (input.has_public_portfolio || input.has_public_collection) &&
    isFilled(input.name) &&
    isFilled(input.profession) &&
    // Either half of the locality is enough — the visible summary and JSON-LD both fall back to state.
    (isFilled(input.city) || isFilled(input.state))
  );
}

/** Roles whose profiles are public artist pages (support/staff accounts are not). */
export const PUBLIC_PROFILE_ROLE_NAMES = ['ARTIST', 'ADMIN'] as const;

/**
 * Whether an account may appear anywhere public: not banned, not deactivated by its owner and not
 * pending deletion. Every public surface (directory, profile, portfolios, sitemap, …) must apply
 * this, so hiding an account is one column flip and never a per-page decision.
 *
 * `alias` is interpolated verbatim, so it must be a trusted table alias, never input.
 */
export const visibleAccountSql = (alias: string): string =>
  `${alias}.banned = false AND ${alias}.is_active = true AND ${alias}.deletion_requested_at IS NULL`;

/**
 * SQL mirror of {@link isArtistShareReady} as a self-contained `EXISTS (…)` clause, for any query
 * that reaches an artist through a user-id column (`p.user_id`, `m.user_id`, …).
 *
 * Every public surface of an artist — the profile, its portfolios, collections, services and media,
 * the sitemap shards that enumerate them — must answer "is this artist public?" identically.
 * Otherwise an incomplete profile is `noindex` while its portfolios are advertised, which is exactly
 * the disagreement the share-ready gate exists to prevent. Also excludes banned, deactivated and
 * pending-deletion accounts and non-artist roles (support).
 *
 * The work half uses the entity rules alone (`publicPortfolioSql` / `publicCollectionSql`), never
 * `PUBLIC_*_PREDICATE`: those call this function, so using them here would recurse.
 *
 * `userIdExpr` is interpolated verbatim, so it must be a trusted column reference, never input.
 */
export const artistShareReadySql = (userIdExpr: string): string => `EXISTS (
    SELECT 1 FROM ${TABLES_ENUM.USERS} sr_u
    INNER JOIN ${TABLES_ENUM.ROLES} sr_r ON sr_r.id = sr_u.role_id
    WHERE sr_u.id = ${userIdExpr}
      AND sr_r.name IN (${PUBLIC_PROFILE_ROLE_NAMES.map((r) => `'${r}'`).join(', ')})
      AND ${visibleAccountSql('sr_u')}
      AND BTRIM(COALESCE(sr_u.name, '')) <> ''
      AND BTRIM(COALESCE(sr_u.profession, '')) <> ''
      AND EXISTS (
        SELECT 1 FROM ${TABLES_ENUM.ADDRESSES} sr_a
        WHERE sr_a.user_id = sr_u.id
          AND (BTRIM(COALESCE(sr_a.city, '')) <> '' OR BTRIM(COALESCE(sr_a.state, '')) <> '')
      )
      AND (
        EXISTS (
          SELECT 1 FROM ${TABLES_ENUM.PORTFOLIOS} sr_p
          WHERE sr_p.user_id = sr_u.id AND ${publicPortfolioSql('sr_p')}
        )
        OR EXISTS (
          SELECT 1 FROM ${TABLES_ENUM.COLLECTIONS} sr_c
          WHERE sr_c.user_id = sr_u.id AND ${publicCollectionSql('sr_c')}
        )
      )
  )`;
