import { Injectable } from '@nestjs/common';
import { BaseRepository } from '@repo/database/repositories';
import { QueryBuilder } from '@repo/database/queryBuilder';
import { Query } from '@repo/database/facades';
import {
  CollectionCompactSchema,
  CollectionFullSchema,
  CollectionFullSchemaColumns,
  CollectionSchema,
  CollectionSchemaColumns,
  FullPortfolioCollectionSchema,
  FullPortfolioCollectionSchemaColumns,
} from '@repo/common-lib/schemas/collection';
import {
  CreateCollectionInput,
  UpdateCollectionInput,
  FullCollection,
  Collection,
  CollectionIndexRequest,
  CollectionMedia,
  FullCollectionMedia,
  FullPortfolioCollection,
  OwnerCollection,
  CollectionNeighbour,
  CollectionNeighbours,
} from '@repo/common-lib/types/collection';
import { EntitySeoFields, SeoTranslation } from '@repo/common-lib/types/ai';
import type { SortModuleItem } from '@repo/common-lib/types/sort-module';
import type { ModuleStatus, ModuleStatusInput } from '@repo/common-lib/types/module-status';
import type { MediaVisibility } from '@repo/common-lib/types/media';
import { TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import { SEO_REGENERATION_MIN_INTERVAL_DAYS } from '@repo/common-lib/constants/cache';
import { artistShareReadySql } from '@repo/common-lib/utils/artist-share-ready';
import { sitemapImagePathSql } from '@repo/common-lib/utils/sitemap-image-sql';
import { DbException } from '@repo/database/exceptions';
import { RequestService } from 'src/common/services/request.service';
import {
  collectionHasVisibleMediaSql,
  listedEntitySql,
  publicCollectionSql,
  visibleMediaSql,
} from 'src/common/utils/public-entity';
import { listNeighbourSql } from 'src/common/utils/list-neighbours';

export type CollectionReadOptions = {
  /** Drop collections of banned, deactivated and pending-deletion accounts (visitor lists). */
  visibleAccountsOnly?: boolean;
};

@Injectable()
export class CollectionRepository extends BaseRepository {
  /**
   * The one definition of "this collection is public" (alias `c`): active, indexable, not blocked,
   * with visible media (`collectionHasVisibleMediaSql`), owned by a share-ready artist. Shared by
   * the sitemap, its count, IndexNow and the SEO metadata state.
   */
  static readonly PUBLIC_COLLECTION_PREDICATE = `${publicCollectionSql('c')}
    AND ${artistShareReadySql('c.user_id')}`;

  /**
   * What `/{u}/collections` lists (alias `c`): active, not blocked, and with at least one visible
   * media (`collectionHasVisibleMediaSql`, which the public lists, slug read and neighbours apply
   * too). Counts the artist nav's section and the milestones; not the SEO
   * `PUBLIC_COLLECTION_PREDICATE`.
   */
  static readonly LISTED_COLLECTION_PREDICATE = `${listedEntitySql('c')} AND ${collectionHasVisibleMediaSql('c')}`;

  /** The emptiness rule on the query builder's own table name (no `c` alias there). */
  private static readonly HAS_VISIBLE_MEDIA = collectionHasVisibleMediaSql('collections');

  /** `visibleMediaSql` for the `media` LEFT JOIN's ON clause, so an empty collection keeps its row. */
  private static readonly VISIBLE_MEDIA_ON = `AND ${visibleMediaSql('media')}`;

  /** The owner's variant of `VISIBLE_MEDIA_ON`: also their switched-off media (never deleted or blocked). */
  private static readonly OWNER_MEDIA_ON =
    'AND media.thumbnail IS NOT NULL AND media.requested_to_delete_at IS NULL AND media.blocked_at IS NULL';

  private readonly BASE_COLUMNS: CollectionSchemaColumns[] = [
    'collections.id',
    'collections.slug',
    'collections.title',
    'collections.is_featured',
    'collections.is_highlight',
    'collections.is_active',
    'collections.is_indexable',
    'collections.seo_title',
    'collections.seo_description',
    'collections.seo_generated_at',
    'collections.description',
    'collections.blocked_at',
    'collections.position',
    'collections.user_id',
    'collections.created_at',
    'collections.updated_at',
  ];

  private readonly COLUMNS: CollectionFullSchemaColumns[] = [
    ...this.BASE_COLUMNS,
    'collection_media.position as cm_position',
    'media.id as m_id',
    'media.thumbnail',
    'media.title as m_title',
  ] as const;


  private readonly FULL_COLUMNS: CollectionFullSchemaColumns[] = [
    ...this.BASE_COLUMNS,
    'collection_media.position as cm_position',
    'media.id as m_id',
    'media.public_id',
    'media.thumbnail',
    'media.video_preview',
    'media.url',
    'media.shape',
    'media.aspect_ratio',
    'media.media_type',
    'media.title as m_title',
    'media.seo_title as m_seo_title',
    'media.seo_alt',
    'media.seo_filename',
    'media.seo_description as m_seo_description',
    'media.is_active as m_is_active',
  ];

  constructor(private readonly requestService: RequestService) {
    super('collections');
  }

  /** Public lists: never returns an empty collection. */
  async getAll(
    filters: CollectionIndexRequest,
    options: CollectionReadOptions = {},
  ): Promise<Collection[]> {
    if (filters.paginated) {
      return this.getAllPaginated(filters, options);
    }
    const query = await this.applyFilters(filters, this.query(), options);
    const results = await query.get<CollectionCompactSchema[]>();
    return this.formatCollections(results);
  }

  /**
   * The atelier list: every collection of `userId` (empty, inactive and blocked included), each
   * with `has_visible_media` and only its visible media (card covers), so an empty one has
   * `media: []`. Same two phases and ORDER BY as `getAllPaginated` when paginated. `userId` is the
   * caller; it overrides any `user_id` in `filters`.
   */
  async getAllForOwner(
    userId: number,
    filters: Omit<CollectionIndexRequest, 'user_id'>,
  ): Promise<OwnerCollection[]> {
    const ownerFilters: CollectionIndexRequest = { ...filters, user_id: userId };
    const hasVisibleMedia = `(${CollectionRepository.HAS_VISIBLE_MEDIA}) AS has_visible_media`;
    let rows: OwnerCollectionRow[];

    if (ownerFilters.paginated) {
      const baseQuery = this.query().select(this.BASE_COLUMNS);
      this.applyWhereFilters(baseQuery, ownerFilters);
      baseQuery.orderBy('collections.position', 'ASC');
      this.requestService.pagination =
        await this.handleOffsetPagination(baseQuery, ownerFilters);
      baseQuery.orderBy('created_at', 'DESC');
      const baseResults = await baseQuery.get<CollectionSchema[]>();
      if (!baseResults.length) return [];

      rows = await this.ownerListQuery(hasVisibleMedia)
        .whereIn('collections.id', baseResults.map((r) => r.id))
        // Mirrors phase 1 (see `getAllPaginated`).
        .orderBy('collections.position', 'ASC')
        .orderBy('collections.id', 'DESC')
        .orderBy('created_at', 'DESC')
        .orderBy('collection_media.position', 'ASC')
        .get<OwnerCollectionRow[]>();
    } else {
      const query = this.ownerListQuery(hasVisibleMedia);
      this.applyWhereFilters(query, ownerFilters);
      // Same order as the unpaginated single-artist branch of `applyFilters`.
      query
        .orderBy('collections.position', 'ASC')
        .orderBy('created_at', 'DESC')
        .orderBy('collections.id', 'DESC')
        .orderBy('collection_media.position', 'ASC');
      rows = await query.get<OwnerCollectionRow[]>();
    }

    const visible = new Map(rows.map((row) => [row.id, Boolean(row.has_visible_media)]));
    return this.formatCollections(rows).map((collection) => ({
      ...collection,
      has_visible_media: visible.get(collection.id) ?? false,
    }));
  }

  private ownerListQuery(hasVisibleMedia: string): QueryBuilder {
    return this.query()
      .select([...this.COLUMNS, hasVisibleMedia])
      .join('id', 'collection_media', 'collection_id', 'LEFT')
      .join('collection_media.media_id', 'media', 'id', 'LEFT', CollectionRepository.VISIBLE_MEDIA_ON);
  }

  /**
   * Two-phase query: paginate on the base table first (1 row per collection),
   * then fetch media for the paginated IDs. This avoids the JOIN row-multiplication
   * bug where LIMIT operates on rows instead of distinct collections.
   */
  private async getAllPaginated(
    filters: CollectionIndexRequest,
    options: CollectionReadOptions,
  ): Promise<Collection[]> {
    // Phase 1 has no media join, so it applies the emptiness rule itself; otherwise phase 2 would
    // drop empty collections and a page would come back short of `per_page`.
    const baseQuery = this.query()
      .select(this.BASE_COLUMNS)
      .where(`(${CollectionRepository.HAS_VISIBLE_MEDIA})`, '=', true);
    this.applyWhereFilters(baseQuery, filters, options);
    // The artist's own order leads on single-artist lists. It must come before pagination, which
    // pushes `id DESC` itself.
    if (filters.user_id) {
      baseQuery.orderBy('collections.position', 'ASC');
    }
    this.requestService.pagination =
      await this.handleOffsetPagination(baseQuery, filters);
    baseQuery.orderBy('created_at', 'DESC');
    const baseResults = await baseQuery.get<CollectionSchema[]>();

    if (!baseResults.length) return [];

    const ids = baseResults.map((r) => r.id);

    const query = this.query()
      .select(this.COLUMNS)
      .whereIn('collections.id', ids)
      .join('id', 'collection_media', 'collection_id', 'LEFT')
      .join('collection_media.media_id', 'media', 'id', 'LEFT');
    // `formatCollections` keeps this row order, so phase 2 must mirror phase 1's ORDER BY exactly,
    // or the right page of collections is shown in the wrong order.
    const ordered = this.whereMediaVisible(query);
    if (filters.user_id) {
      ordered
        .orderBy('collections.position', 'ASC')
        .orderBy('collections.id', 'DESC')
        .orderBy('created_at', 'DESC');
    } else {
      ordered.orderBy('created_at', 'DESC');
    }
    const result = await ordered
      .orderBy('collection_media.position', 'ASC')
      .get<CollectionCompactSchema[]>();

    return this.formatCollections(result);
  }

  /**
   * The public collection page: `null` when it has no visible media, for everyone (the owner edits
   * it through `getBySlugForOwner`). Inactive/blocked are left to the caller (`canSeeHidden`).
   * The media filters sit in the LEFT JOIN's ON clause; emptiness is the explicit WHERE.
   */
  async getPublicBySlug(slug: string, userId: number): Promise<FullCollection | null> {
    const result = await this.slugQuery(slug, userId, CollectionRepository.VISIBLE_MEDIA_ON)
      .where(`(${CollectionRepository.HAS_VISIBLE_MEDIA})`, '=', true)
      .orderBy('collection_media.position', 'ASC')
      .get<CollectionFullSchema[]>();

    if (!result?.length) return null;
    return this.formatFullCollection(result);
  }

  /**
   * The owner's editor: the collection whatever its media count, with the media the owner switched
   * off (a save replaces the whole list). Deleted and blocked media are never loaded. The media
   * filters sit in the LEFT JOIN's ON clause, so a collection with none still returns its row.
   */
  async getBySlugForOwner(slug: string, userId: number): Promise<FullCollection | null> {
    const result = await this.slugQuery(slug, userId, CollectionRepository.OWNER_MEDIA_ON)
      .orderBy('collection_media.position', 'ASC')
      .get<CollectionFullSchema[]>();

    if (!result?.length) return null;
    return this.formatFullCollection(result, { includeInactive: true });
  }

  private slugQuery(slug: string, userId: number, mediaOn: string): QueryBuilder {
    return this.query()
      .select(this.FULL_COLUMNS)
      .where('slug', '=', slug)
      .where('user_id', '=', userId)
      .join('id', 'collection_media', 'collection_id', 'LEFT')
      .join('collection_media.media_id', 'media', 'id', 'LEFT', mediaOn);
  }

  /**
   * Whether the collection exists publicly right now, read on every metadata request (never cached:
   * media changes don't invalidate the SEO cache). `null` when it is missing, blocked or empty;
   * otherwise `is_public` is `PUBLIC_COLLECTION_PREDICATE` (drives `noindex`).
   */
  async getPublicStateBySlug(slug: string, userId: number): Promise<{ is_public: boolean } | null> {
    const result = await Query.raw(
      `SELECT (${CollectionRepository.PUBLIC_COLLECTION_PREDICATE}) AS is_public
       FROM ${TABLES_ENUM.COLLECTIONS} c
       WHERE c.slug = $1 AND c.user_id = $2 AND c.blocked_at IS NULL
         AND ${collectionHasVisibleMediaSql('c')}
       LIMIT 1`,
      [slug, userId],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    const row = (Array.isArray(rows) ? rows : [])[0] as { is_public: boolean } | undefined;
    return row ? { is_public: Boolean(row.is_public) } : null;
  }

  async getFullById(id: number): Promise<FullCollection | null> {
    const query = this.query()
      .select(this.FULL_COLUMNS)
      .where('collections.id', '=', id)
      .join('id', 'collection_media', 'collection_id', 'LEFT')
      .join('collection_media.media_id', 'media', 'id', 'LEFT');
    // Only feeds the SEO writer, whose copy should describe what the public actually sees.
    const result = await this.whereMediaVisible(query)
      .orderBy('collection_media.position', 'ASC')
      .get<CollectionFullSchema[]>();

    if (!result || (Array.isArray(result) && result.length === 0)) {
      // Still return base collection when it has no media yet
      const base = await this.query()
        .select(this.BASE_COLUMNS)
        .where('id', '=', id)
        .first<CollectionSchema>();
      return base ? { ...this.formatBaseCollection(base), media: [] } : null;
    }
    return this.formatFullCollection(Array.isArray(result) ? result : [result]);
  }

  /**
   * The collections either side of `currentId` in its artist's `/{u}/collections` list (see
   * `listNeighbourSql`). Must change together with the single-artist unpaginated ORDER BY in
   * `applyFilters` and with `LISTED_COLLECTION_PREDICATE`, or neighbours drift from the list.
   */
  async getNeighbours(currentId: number): Promise<CollectionNeighbours> {
    const source = {
      table: TABLES_ENUM.COLLECTIONS,
      alias: 'c',
      listedPredicate: CollectionRepository.LISTED_COLLECTION_PREDICATE,
      columns: ['id', 'slug', 'title'],
    };
    const [next, prev] = await Promise.all(
      (['next', 'prev'] as const).map(async (side) => {
        const result = await Query.raw(listNeighbourSql(source, side), [currentId]);
        const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
        return ((Array.isArray(rows) ? rows : [])[0] as CollectionNeighbour | undefined) ?? null;
      }),
    );
    return { next, prev };
  }

  /**
   * Mark every collection displaying this media as needing fresh SEO — see `PortfolioRepository`'s
   * counterpart for why the stamp is backdated rather than cleared. A collection's copy is built
   * almost entirely from its media, so it goes stale when an image gains its own AI metadata; the
   * nightly sweep then regenerates it once.
   */
  async markSeoStaleByMediaId(mediaId: number): Promise<void> {
    await Query.raw(
      `UPDATE ${TABLES_ENUM.COLLECTIONS}
       SET seo_generated_at = seo_generated_at - INTERVAL '1 second'
       WHERE id IN (
         SELECT collection_id FROM ${TABLES_ENUM.COLLECTION_MEDIA} WHERE media_id = $1
       )`,
      [mediaId],
    );
  }

  /**
   * Collections with no SEO yet, or content newer than last SEO generation — throttled to one
   * rewrite per `SEO_REGENERATION_MIN_INTERVAL_DAYS`; see `PortfolioRepository`'s counterpart.
   */
  async findDueForSeoGeneration(): Promise<{ id: number; user_id: number }[]> {
    const result = await Query.raw(
      `SELECT id, user_id
       FROM ${TABLES_ENUM.COLLECTIONS}
       WHERE blocked_at IS NULL
         AND is_active = true
         AND is_indexable = true
         AND (
           seo_generated_at IS NULL
           OR (
             seo_generated_at < updated_at
             AND seo_generated_at < NOW() - (INTERVAL '1 day' * ${SEO_REGENERATION_MIN_INTERVAL_DAYS})
           )
         )
       ORDER BY updated_at ASC`,
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return (Array.isArray(rows) ? rows : []).map((row: { id: number; user_id: number }) => ({
      id: Number(row.id),
      user_id: Number(row.user_id),
    }));
  }

  /**
   * Sitemap enumeration: publicly indexable collections + owner username + up to `imageCap` gallery
   * thumbnail PATHS (ordered by pivot position). Same visibility predicate as
   * `findDueForSeoGeneration`. Paths are signed into URLs by the sitemap service.
   */
  async getSitemapCollections(
    limit: number,
    offset: number,
    imageCap: number,
  ): Promise<{ username: string; slug: string; updated_at: string; image_paths: string[] }[]> {
    const result = await Query.raw(
      `SELECT c.slug, c.updated_at, u.username,
         COALESCE((
           SELECT array_agg(x.image)
           FROM (
             SELECT ${sitemapImagePathSql('m')} AS image
             FROM ${TABLES_ENUM.COLLECTION_MEDIA} cm
             JOIN ${TABLES_ENUM.MEDIA} m ON m.id = cm.media_id
              WHERE cm.collection_id = c.id
                AND m.thumbnail IS NOT NULL AND m.requested_to_delete_at IS NULL
                AND m.blocked_at IS NULL AND m.is_active = true
             ORDER BY cm.position ASC
             LIMIT $3
           ) x
         ), ARRAY[]::text[]) AS image_paths
       FROM ${TABLES_ENUM.COLLECTIONS} c
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = c.user_id
       WHERE ${CollectionRepository.PUBLIC_COLLECTION_PREDICATE}
       ORDER BY c.id ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset, imageCap],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return (Array.isArray(rows) ? rows : []).map(
      (row: { username: string; slug: string; updated_at: string; image_paths: string[] | null }) => ({
        username: row.username,
        slug: row.slug,
        updated_at: row.updated_at,
        image_paths: row.image_paths ?? [],
      }),
    );
  }

  /** Count for `getSitemapCollections` (same predicate). */
  async countSitemapCollections(): Promise<number> {
    const result = await Query.raw(
      `SELECT COUNT(*)::int AS count FROM ${TABLES_ENUM.COLLECTIONS} c
       WHERE ${CollectionRepository.PUBLIC_COLLECTION_PREDICATE}`,
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return Number((Array.isArray(rows) ? rows : [])[0]?.count ?? 0);
  }

  /**
   * Persist the EN-fallback SEO onto the main row and stamp `seo_generated_at` via DB
   * `CURRENT_TIMESTAMP` (same statement) so it equals the trigger-set `updated_at` and the row
   * settles instead of being regenerated on every batch run.
   */
  async updateSeoById(id: number, seo: EntitySeoFields): Promise<void> {
    await Query.raw(
      `UPDATE ${TABLES_ENUM.COLLECTIONS}
       SET seo_title = $1, seo_description = $2, seo_generated_at = CURRENT_TIMESTAMP
       WHERE id = $3`,
      [seo.seo_title ?? null, seo.seo_description ?? null, id],
    );
  }

  /**
   * Lean SEO-only read for `generateMetadata`, localized to the request language. This is the
   * cached copy; whether the collection exists publicly and its `noindex` come from
   * `getPublicStateBySlug`.
   */
  async getSeoMetadataBySlug(
    slug: string,
    userId: number,
  ): Promise<CollectionSeoRow | null> {
    const lang = this.requestService.language ?? DEFAULT_LANGUAGE;
    const result = await Query.raw(
      // `cover`: collections have no stored cover, so the first active media (pivot order) stands in
      // as the share image — it used to be hard-coded null, so every collection shared the brand logo.
      `SELECT c.title, c.description,
              (SELECT ${sitemapImagePathSql('m')}
                 FROM ${TABLES_ENUM.COLLECTION_MEDIA} cm
                 JOIN ${TABLES_ENUM.MEDIA} m ON m.id = cm.media_id
                WHERE cm.collection_id = c.id AND m.thumbnail IS NOT NULL
                  AND m.requested_to_delete_at IS NULL
                  AND m.blocked_at IS NULL AND m.is_active = true
                ORDER BY cm.position ASC
                LIMIT 1) AS cover,
              COALESCE(ct.seo_title, c.seo_title) AS seo_title,
              COALESCE(ct.seo_description, c.seo_description) AS seo_description
       FROM ${TABLES_ENUM.COLLECTIONS} c
       LEFT JOIN ${TABLES_ENUM.COLLECTION_TRANSLATIONS} ct
         ON ct.collection_id = c.id AND ct.language_code = $1
       WHERE c.slug = $2 AND c.user_id = $3 AND c.blocked_at IS NULL
       LIMIT 1`,
      [lang, slug, userId],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    const row = (Array.isArray(rows) ? rows : [])[0] as CollectionSeoRow | undefined;
    if (!row) return null;
    return {
      title: row.title,
      description: row.description ?? null,
      seo_title: row.seo_title ?? null,
      seo_description: row.seo_description ?? null,
      cover: row.cover ?? null,
    };
  }

  /**
   * Distinct content TAGS across the collection's media, localized to the request language
   * (COALESCE translation → English name). Feeds `CollectionPage.keywords` — collections carry no
   * categories of their own, so their keywords aggregate the media's LLM-assigned tags.
   */
  async getTagsByCollectionId(collectionId: number): Promise<string[]> {
    const lang = this.requestService.language ?? DEFAULT_LANGUAGE;
    const result = await Query.raw(
      // Ranked by how many of the collection's works carry the tag: alphabetical order surfaced
      // one-off tags ("Bird, Car, Countryside…" on a city set) ahead of what the set is about.
      `SELECT COALESCE(ct.name, c.name) AS name
       FROM ${TABLES_ENUM.COLLECTION_MEDIA} cm
       INNER JOIN ${TABLES_ENUM.MEDIA} m ON m.id = cm.media_id AND m.requested_to_delete_at IS NULL
       INNER JOIN ${TABLES_ENUM.MEDIA_CATEGORIES} mc ON mc.media_id = cm.media_id
       INNER JOIN ${TABLES_ENUM.CATEGORIES} c
         ON c.id = mc.category_id AND c.type = 'TAGS' AND c.is_active = true
       LEFT JOIN ${TABLES_ENUM.CATEGORY_TRANSLATIONS} ct
         ON ct.category_id = c.id AND ct.language_code = $1
       WHERE cm.collection_id = $2
       GROUP BY c.id, COALESCE(ct.name, c.name)
       ORDER BY COUNT(DISTINCT cm.media_id) DESC, name
       LIMIT 8`,
      [lang, collectionId],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return (Array.isArray(rows) ? rows : [])
      .map((r) => (r as { name?: string | null }).name)
      .filter((n): n is string => !!n);
  }

  /** Upsert per-locale SEO rows into collection_translations (one row per app language). */
  async upsertSeoTranslations(collectionId: number, rows: SeoTranslation[]): Promise<void> {
    for (const r of rows) {
      await Query.raw(
        `INSERT INTO ${TABLES_ENUM.COLLECTION_TRANSLATIONS} (language_code, collection_id, seo_title, seo_description)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (language_code, collection_id)
         DO UPDATE SET seo_title = EXCLUDED.seo_title, seo_description = EXCLUDED.seo_description`,
        [r.language_code, collectionId, r.seo_title ?? null, r.seo_description ?? null],
      );
    }
  }

  async getOneCompact(id: number) {
    const result = await this.query().select(this.BASE_COLUMNS).where('id', '=', id).first<CollectionSchema>();
    return result ? this.formatBaseCollection(result) : null;
  }

  /**
   * Saves the artist's chosen order. Rows whose position is unchanged are untouched, and a row
   * whose SEO was fresh stays fresh: a reorder is not a content change, and without that the
   * nightly sweep would regenerate (and bill) every collection that moved.
   */
  async updatePositions(userId: number, items: SortModuleItem[]): Promise<number> {
    return this.updatePositionsForOwner(userId, items, { seoStampColumn: 'seo_generated_at' });
  }

  /** Partial `is_highlight` / `is_active` write; `null` when nothing changed. Same SEO rule as above. */
  async updateStatus(
    id: number,
    userId: number,
    input: ModuleStatusInput,
  ): Promise<ModuleStatus | null> {
    return this.updateStatusForOwner(id, userId, input, { seoStampColumn: 'seo_generated_at' });
  }

  async slugExists(slug: string, userId: number): Promise<boolean> {
    const result = await this.query()
      .where('slug', '=', slug)
      .where('user_id', '=', userId)
      .exists();

    return !!result;
  }

  /**
   * Titles are unique per user, never globally. Matched case-insensitively and trimmed.
   * Pass `excludeId` on update to skip the row being edited.
   */
  async titleExists(title: string, userId: number, excludeId?: number): Promise<boolean> {
    const query = this.query()
      .where('LOWER(TRIM(collections.title))', '=', title.trim().toLowerCase())
      .where('user_id', '=', userId);

    if (excludeId != null) query.where('id', '!=', excludeId);

    return !!(await query.exists());
  }

  async countHighlights(userId: number): Promise<number> {
    return this.query()
      .where('user_id', '=', userId)
      .where('is_highlight', '=', true)
      .count();
  }

  async create({ media, ...collectionData }: CreateCollectionInput): Promise<Collection> {
    const cols = Object.keys(collectionData);
    const values = Object.values(collectionData);

    const collectionResult = await this.query().insertAndGet<CollectionSchema>(cols, values);
    if (!collectionResult) {
      throw new DbException('Could not create collection');
    }

    if (media?.length) {
      await this.attachMedia(collectionResult.id, media);
    }

    return { ...collectionResult, media: [] };
  }

  async updateById(id: number, { media, ...collectionData }: UpdateCollectionInput): Promise<Collection> {
    const cols = Object.keys(collectionData);
    const values = Object.values(collectionData) as string[];

    if (cols.length && values.length) {
      await this.query().where('id', '=', id).update(cols, values);
    }

    await this.attachMedia(id, media);

    const result = await this.query()
      .select(this.BASE_COLUMNS)
      .where('id', '=', id)
      .first<CollectionSchema>();

    if (!result) {
      throw new DbException('Could not update collection');
    }

    return this.formatBaseCollection(result);
  }

  /**
   * The media a collection shows: processed, not blocked by moderation, and not switched off by
   * its owner. Every media join goes through here so a new read can't forget the `is_active` half.
   *
   * `includeInactive` is only for the owner's editor: a save replaces the whole media list
   * (`attachMedia` removes what it isn't given), so an editor loaded without inactive media would
   * silently drop them from the collection on the next save.
   *
   * The public half is `visibleMediaSql` (`VISIBLE_MEDIA_ON` / `collectionHasVisibleMediaSql`);
   * keep the two in step.
   */
  private whereMediaVisible(
    query: QueryBuilder,
    { includeInactive = false }: MediaVisibility = {},
  ): QueryBuilder {
    query
      .where('media.thumbnail', 'IS NOT', null)
      .where('media.requested_to_delete_at', 'IS', null)
      .where('media.blocked_at', 'IS', null);
    if (!includeInactive) query.where('media.is_active', '=', true);
    return query;
  }

  private async attachMedia(collectionId: number, media: { id: number; position: number }[]) {
    await Query.raw(
      `DELETE FROM ${TABLES_ENUM.COLLECTION_MEDIA} WHERE collection_id = $1`,
      [collectionId],
    );
    if (!media.length) return;
    await Query.raw(
      `INSERT INTO ${TABLES_ENUM.COLLECTION_MEDIA} (collection_id, media_id, position)
       SELECT $1, v.media_id, v.position
       FROM unnest($2::int[], $3::int[]) AS v(media_id, position)
       INNER JOIN ${TABLES_ENUM.MEDIA} m ON m.id = v.media_id
       WHERE m.requested_to_delete_at IS NULL`,
      [collectionId, media.map((item) => item.id), media.map((item) => item.position)],
    );
  }

  async delete(id: number) {
    return await this.query().where('id', '=', id).delete();
  }

  private applyWhereFilters(
    query: QueryBuilder,
    filters: CollectionIndexRequest,
    options: CollectionReadOptions = {},
  ): void {
    if (filters.user_id) {
      query.where('user_id', '=', filters.user_id);
    }
    if (options.visibleAccountsOnly) {
      query
        .join('collections.user_id', 'users', 'id', 'INNER')
        .where('users.banned', '=', false)
        .where('users.is_active', '=', true)
        .where('users.deletion_requested_at', 'IS', null);
    }
    if (typeof filters.is_featured === 'boolean') {
      query.where('is_featured', '=', filters.is_featured);
    }
    if (typeof filters.is_highlight === 'boolean') {
      query.where('is_highlight', '=', filters.is_highlight);
    }
    if (typeof filters.is_active === 'boolean') {
      query.where('is_active', '=', filters.is_active);
    }
    if (typeof filters.blocked === 'boolean') {
      if (filters.blocked) {
        query.where('blocked_at', 'IS NOT', null);
      } else {
        query.where('blocked_at', 'IS', null);
      }
    }
  }

  public async getPortfolioCollections(portfolioId: number): Promise<FullPortfolioCollection[]> {
    const PORTFOLIO_COLS: FullPortfolioCollectionSchemaColumns[] = [
      'portfolio_collection.position as pc_position',
    ];

    const query = this.query()
      .select([...this.FULL_COLUMNS, ...PORTFOLIO_COLS])
      .join('id', 'portfolio_collection', 'collection_id', 'LEFT')
      .join('id', 'collection_media', 'collection_id', 'LEFT')
      .join('collection_media.media_id', 'media', 'id', 'LEFT')
      .where('portfolio_collection.portfolio_id', portfolioId);
    const rows = await this.whereMediaVisible(query)
      .orderBy('portfolio_collection.position', 'ASC')
      .orderBy('collection_media.position', 'ASC')
      .get<FullPortfolioCollectionSchema[]>();

    return this.formatPortfolioCollections(rows);
  }

  /**
   * The owner's editor variant of `getPortfolioCollections`: the media filters sit in the LEFT
   * JOIN's ON clause, so an attached collection with no visible media is still returned (with
   * `media: []`). Without it, a save (which replaces the attached list) would detach it.
   */
  public async getPortfolioCollectionsForOwner(portfolioId: number): Promise<FullPortfolioCollection[]> {
    const PORTFOLIO_COLS: FullPortfolioCollectionSchemaColumns[] = [
      'portfolio_collection.position as pc_position',
    ];

    const rows = await this.query()
      .select([...this.FULL_COLUMNS, ...PORTFOLIO_COLS])
      .join('id', 'portfolio_collection', 'collection_id', 'INNER')
      .join('id', 'collection_media', 'collection_id', 'LEFT')
      .join('collection_media.media_id', 'media', 'id', 'LEFT', CollectionRepository.VISIBLE_MEDIA_ON)
      .where('portfolio_collection.portfolio_id', portfolioId)
      .orderBy('portfolio_collection.position', 'ASC')
      .orderBy('collection_media.position', 'ASC')
      .get<FullPortfolioCollectionSchema[]>();

    return this.formatPortfolioCollections(rows);
  }

  private formatPortfolioCollections(rows: FullPortfolioCollectionSchema[]): FullPortfolioCollection[] {
    const map = new Map<number, FullPortfolioCollection>();

    for (const row of rows) {
      let collection = map.get(row.id);
      if (!collection) {
        collection = {
          id: row.id,
          slug: row.slug,
          title: row.title,
          is_featured: row.is_featured,
          is_highlight: row.is_highlight,
          is_active: row.is_active,
          is_indexable: row.is_indexable,
          seo_title: row.seo_title,
          seo_description: row.seo_description,
          seo_generated_at: row.seo_generated_at,
          description: row.description,
          blocked_at: row.blocked_at,
          user_id: row.user_id,
          created_at: row.created_at,
          updated_at: row.updated_at,
          position: row.pc_position,
          media: [],
        };
        map.set(row.id, collection);
      }

      if (row.m_id && !collection.media.some((m) => m.id === row.m_id)) {
        collection.media.push({
          id: row.m_id,
          public_id: row.public_id,
          title: row.m_title,
          position: row.cm_position,
          thumbnail: row.thumbnail,
          video_preview: row.video_preview,
          url: row.url,
          seo_filename: row.seo_filename,
          seo_title: row.m_seo_title,
          seo_alt: row.seo_alt,
          seo_description: row.m_seo_description,
          shape: row.shape,
          aspect_ratio: row.aspect_ratio ?? '1:1',
          media_type: row.media_type ?? 'IMAGE',
          is_highlight: row.is_highlight
        });
      }
    }

    return Array.from(map.values());
  }

  protected async applyFilters(
    filters: CollectionIndexRequest,
    query: QueryBuilder,
    options: CollectionReadOptions = {},
  ): Promise<QueryBuilder> {
    query.select(this.COLUMNS)
      .join('id', 'collection_media', 'collection_id', 'LEFT')
      .join('collection_media.media_id', 'media', 'id', 'LEFT')
      .where(`(${CollectionRepository.HAS_VISIBLE_MEDIA})`, '=', true);
    this.whereMediaVisible(query);

    this.applyWhereFilters(query, filters, options);

    // Single-artist lists lead with the artist's own order, before pagination pushes `id DESC`.
    // The unpaginated order (position, created_at DESC, id DESC) is mirrored by `getNeighbours`.
    if (filters.user_id) {
      query.orderBy('collections.position', 'ASC');
    }
    this.requestService.pagination =
      await this.handleOffsetPagination(query, filters);
    query.orderBy('created_at', 'DESC');
    if (filters.user_id) {
      query.orderBy('collections.id', 'DESC');
    }
    query.orderBy('collection_media.position', 'ASC');

    return query;
  }

  private formatBaseCollection(result: CollectionSchema): Collection {
    return {
      id: result.id,
      slug: result.slug,
      title: result.title,
      is_featured: result.is_featured,
      is_highlight: result.is_highlight,
      is_active: result.is_active,
      is_indexable: result.is_indexable,
      position: result.position,
      seo_title: result.seo_title,
      seo_description: result.seo_description,
      seo_generated_at: result.seo_generated_at,
      description: result.description,
      blocked_at: result.blocked_at,
      user_id: result.user_id,
      created_at: result.created_at,
      updated_at: result.updated_at,
      media: [],
    };
  }

  private formatCollections(rows: CollectionCompactSchema[]): Collection[] {
    const map = new Map<number, Collection>();

    for (const row of rows) {
      if (!map.has(row.id)) {
        map.set(row.id, {
          id: row.id,
          slug: row.slug,
          title: row.title,
          is_featured: row.is_featured,
          is_highlight: row.is_highlight,
          is_active: row.is_active,
          is_indexable: row.is_indexable,
          position: row.position,
          seo_title: row.seo_title,
          seo_description: row.seo_description,
          seo_generated_at: row.seo_generated_at,
          description: row.description,
          blocked_at: row.blocked_at,
          user_id: row.user_id,
          created_at: row.created_at,
          updated_at: row.updated_at,
          media: [],
        });
      }

      if (row.m_id) {
        const media: CollectionMedia = {
          id: row.m_id,
          thumbnail: row.thumbnail,
          title: row.m_title,
          position: row.cm_position,
        };
        map.get(row.id)!.media.push(media);
      }
    }

    return Array.from(map.values());
  }

  /**
   * `includeInactive` (the owner's editor) also maps each media's `is_active`, so the editor can
   * mark switched-off media. Public reads only load active media and keep their shape.
   */
  private formatFullCollection(
    result: CollectionFullSchema[],
    { includeInactive = false }: MediaVisibility = {},
  ): FullCollection {
    const mediaMap = new Map<number, FullCollectionMedia>();

    for (const row of result) {
      if (!row.m_id || mediaMap.has(row.m_id)) continue;

      mediaMap.set(row.m_id, {
        id: row.m_id,
        public_id: row.public_id,
        title: row.m_title,
        position: row.cm_position,
        thumbnail: row.thumbnail,
        video_preview: row.video_preview,
        url: row.url,
        seo_title: row.m_seo_title,
        seo_filename: row.seo_filename,
        seo_alt: row.seo_alt,
        seo_description: row.m_seo_description,
        shape: row.shape,
        aspect_ratio: row.aspect_ratio ?? '1:1',
        media_type: row.media_type ?? 'IMAGE',
        is_highlight: row.is_highlight,
        ...(includeInactive ? { is_active: row.m_is_active ?? true } : {}),
      });
    }

    const first = result[0];

    return {
      id: first.id,
      slug: first.slug,
      title: first.title,
      is_featured: first.is_featured,
      is_highlight: first.is_highlight,
      is_active: first.is_active,
      is_indexable: first.is_indexable,
      position: first.position,
      seo_title: first.seo_title,
      seo_description: first.seo_description,
      seo_generated_at: first.seo_generated_at,
      description: first.description,
      blocked_at: first.blocked_at,
      user_id: first.user_id,
      created_at: first.created_at,
      updated_at: first.updated_at,
      media: Array.from(mediaMap.values()),
    };
  }
}

/** A `getAllForOwner` row: the list columns plus the emptiness flag. */
type OwnerCollectionRow = CollectionCompactSchema & { has_visible_media: boolean };

type CollectionSeoRow = {
  title: string;
  description: string | null;
  seo_title: string | null;
  seo_description: string | null;
  /** Storage path of the share image (first active media), or null for an empty collection. */
  cover: string | null;
};
