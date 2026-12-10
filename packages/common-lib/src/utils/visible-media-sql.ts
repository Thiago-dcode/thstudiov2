import { TABLES_ENUM } from '../constants/enums';

/**
 * The single "has visible media" rule for portfolios and collections, as SQL.
 *
 * A media item is visible when it is processed (has a thumbnail), not marked for deletion, not
 * blocked by moderation and not switched off by its owner: the same conditions every public media
 * read applies. A portfolio or collection with no visible media is empty, and an empty one is not
 * public anywhere (lists, its own URL, neighbours, sitemap, share-ready). The owner's atelier reads
 * still return it, with `has_visible_media` from these helpers.
 *
 * Every public predicate (`PUBLIC_*_PREDICATE`, `LISTED_*_PREDICATE`, `artistShareReadySql`) and
 * every public read builds on these three helpers. Don't write a second copy of the rule.
 *
 * Every `alias` is interpolated verbatim, so it must be a trusted table alias, never input. The
 * inner aliases (`hv_*`) are reserved for these helpers.
 */
export const visibleMediaSql = (alias: string): string =>
  `${alias}.thumbnail IS NOT NULL AND ${alias}.requested_to_delete_at IS NULL
    AND ${alias}.blocked_at IS NULL AND ${alias}.is_active = true`;

/** `EXISTS` clause: the collection on `collectionAlias` has at least one visible media item. */
export const collectionHasVisibleMediaSql = (collectionAlias: string): string => `EXISTS (
    SELECT 1 FROM ${TABLES_ENUM.COLLECTION_MEDIA} hv_cm
    INNER JOIN ${TABLES_ENUM.MEDIA} hv_cm_m ON hv_cm_m.id = hv_cm.media_id
    WHERE hv_cm.collection_id = ${collectionAlias}.id AND ${visibleMediaSql('hv_cm_m')}
  )`;

/**
 * The portfolio on `portfolioAlias` has at least one visible media item, either directly
 * (`portfolio_media`) or inside one of its collections (`portfolio_collection`). That is what its
 * public page renders, so a collection-only portfolio is not empty. Wrapped in parentheses.
 */
export const portfolioHasVisibleMediaSql = (portfolioAlias: string): string => `(EXISTS (
    SELECT 1 FROM ${TABLES_ENUM.PORTFOLIO_MEDIA} hv_pm
    INNER JOIN ${TABLES_ENUM.MEDIA} hv_pm_m ON hv_pm_m.id = hv_pm.media_id
    WHERE hv_pm.portfolio_id = ${portfolioAlias}.id AND ${visibleMediaSql('hv_pm_m')}
  ) OR EXISTS (
    SELECT 1 FROM ${TABLES_ENUM.PORTFOLIO_COLLECTION} hv_pc
    INNER JOIN ${TABLES_ENUM.COLLECTION_MEDIA} hv_pc_cm ON hv_pc_cm.collection_id = hv_pc.collection_id
    INNER JOIN ${TABLES_ENUM.MEDIA} hv_pc_m ON hv_pc_m.id = hv_pc_cm.media_id
    WHERE hv_pc.portfolio_id = ${portfolioAlias}.id AND ${visibleMediaSql('hv_pc_m')}
  ))`;

/**
 * The entity half of "this portfolio is public" (alias `alias`): active, indexable, not blocked
 * and not empty. `PortfolioRepository.PUBLIC_PORTFOLIO_PREDICATE` is this plus the artist's
 * share-ready check; `artistShareReadySql` uses this alone, since it is itself that check.
 */
export const publicPortfolioSql = (alias: string): string =>
  `${alias}.blocked_at IS NULL AND ${alias}.is_active = true AND ${alias}.is_indexable = true
    AND ${portfolioHasVisibleMediaSql(alias)}`;

/** Same as {@link publicPortfolioSql} for a collection (`PUBLIC_COLLECTION_PREDICATE`'s entity half). */
export const publicCollectionSql = (alias: string): string =>
  `${alias}.blocked_at IS NULL AND ${alias}.is_active = true AND ${alias}.is_indexable = true
    AND ${collectionHasVisibleMediaSql(alias)}`;
