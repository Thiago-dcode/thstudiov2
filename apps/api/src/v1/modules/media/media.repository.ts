import { Injectable } from '@nestjs/common';
import { ENUMS, TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import type { CategoryBase } from '@repo/common-lib/types/category';
import { DEFAULT_MEDIA_ORDER_BY } from '@repo/common-lib/constants/media';
import { MediaHelper } from '@repo/common-lib/utils/media';
import {
  MediaSchema,
  MediaWithUserSchema,
} from '@repo/common-lib/schemas/media';
import {
  Media,
  MediaWithUser,
  MediaIndexRequest,
} from '@repo/common-lib/types/media';
import { QueryBuilder } from '@repo/database/queryBuilder';
import { Query } from '@repo/database/facades';
import { rawRows } from '@repo/database/repositories/user-milestones';
import { MediaRepository as BaseMediaRepository } from '@repo/database/repositories/media';
import { RequestService } from 'src/common/services/request.service';

type MediaUsageCountRow = {
  collections_count?: string | number | null;
  portfolios_count?: string | number | null;
  categories?: CategoryBase[] | null;
};

/**
 * HTTP-facing media repository: pagination + locale-aware SEO/tag reads.
 * Core CRUD/sitemap live on the database base class.
 */
@Injectable()
export class MediaRepository extends BaseMediaRepository {
  constructor(private readonly requestService: RequestService) {
    super();
  }

  /**
   * Where each media is used, as correlated subqueries (the pivots are indexed on the media side
   * for this). A portfolio counts once whether it shows the media directly or through one of its
   * collections — `UNION` dedupes the two paths — because both render it on the portfolio page.
   */
  private static readonly USAGE_COUNT_COLUMNS = [
    `(SELECT COUNT(*) FROM ${TABLES_ENUM.COLLECTION_MEDIA} ucm
      WHERE ucm.media_id = ${TABLES_ENUM.MEDIA}.id) AS collections_count`,
    `(SELECT COUNT(*) FROM (
        SELECT upm.portfolio_id FROM ${TABLES_ENUM.PORTFOLIO_MEDIA} upm
        WHERE upm.media_id = ${TABLES_ENUM.MEDIA}.id
        UNION
        SELECT upc.portfolio_id FROM ${TABLES_ENUM.PORTFOLIO_COLLECTION} upc
        INNER JOIN ${TABLES_ENUM.COLLECTION_MEDIA} upcm ON upcm.collection_id = upc.collection_id
        WHERE upcm.media_id = ${TABLES_ENUM.MEDIA}.id
      ) used_in_portfolios) AS portfolios_count`,
  ];

  /**
   * The media's disciplines / art styles as a JSON array, named for the request language (the same
   * COALESCE translation → main-row name the picker lists them with). TAGS are left out: they are
   * the AI's, and the artist cannot pick or remove them.
   *
   * The language is whitelisted against the enum because it is inlined into the SQL text; a value
   * outside it falls back to the default instead of reaching the query.
   */
  private categoriesColumn(): string {
    const requested = this.requestService.language;
    const lang = ENUMS.LANGUAGE_CODE.find((code) => code === requested) ?? DEFAULT_LANGUAGE;
    return `(SELECT COALESCE(json_agg(json_build_object(
        'id', c.id,
        'name', COALESCE(ct.name, c.name),
        'slug', c.slug,
        'type', c.type,
        'tags', '[]'::json,
        'thumbnail', c.thumbnail,
        'is_featured', c.is_featured,
        'is_active', c.is_active,
        'parent_id', c.parent_id
      ) ORDER BY c.id), '[]'::json)
      FROM ${TABLES_ENUM.MEDIA_CATEGORIES} mcat
      INNER JOIN ${TABLES_ENUM.CATEGORIES} c
        ON c.id = mcat.category_id AND c.is_active = true AND c.type <> 'TAGS'
      LEFT JOIN ${TABLES_ENUM.CATEGORY_TRANSLATIONS} ct
        ON ct.category_id = c.id AND ct.language_code = '${lang}'
      WHERE mcat.media_id = ${TABLES_ENUM.MEDIA}.id) AS categories`;
  }

  async getAll(
    filters: MediaIndexRequest = {},
    options: { maxRows?: number } = {},
  ): Promise<Media[] | MediaWithUser[]> {
    const compact = filters.compact !== false;
    const baseQuery = this.withLocation(
      compact ? this.query() : this.query().join('user_id', 'users', 'id'),
    );
    const query = await this.applyFilters(filters, baseQuery, compact);
    // One row per media (the joins are 1:1), so a LIMIT here cannot cut a media in half.
    if (!filters.paginated && options.maxRows) query.orderBy('id', 'DESC').limit(options.maxRows);

    if (compact) {
      const results = await query.get<(MediaSchema & MediaUsageCountRow)[]>();
      return results.map((result) => ({
        ...this.formatMedia(result),
        // COUNT(*) is a bigint, which pg hands back as a string.
        ...(filters.with_usage_counts && {
          collections_count: Number(result.collections_count ?? 0),
          portfolios_count: Number(result.portfolios_count ?? 0),
        }),
        ...(filters.with_categories && { categories: result.categories ?? [] }),
      }));
    }

    const results = await query.get<MediaWithUserSchema[]>();
    return results.map((result) => this.formatMediaWithUser(result));
  }

  /**
   * The conditions of a media list (search, owner, folder and the status/shape filters), without
   * columns, ordering or paging. Shared by the list itself and by `countByFolders`, so a count
   * always answers the same question the list does.
   */
  applyWhereFilters(
    filters: MediaIndexRequest,
    query: QueryBuilder,
    compact = true,
  ): QueryBuilder {
    query.where('media.requested_to_delete_at', 'IS', null);
    if (filters.search) {
      const term = `%${filters.search}%`;
      query.join('folder_id', 'user_folders', 'id', 'LEFT');
      query.whereGroup([
        ['title', 'ILIKE', term, 'where'],
        ['seo_alt', 'ILIKE', term, 'orWhere'],
        ['seo_title', 'ILIKE', term, 'orWhere'],
        ['seo_description', 'ILIKE', term, 'orWhere'],
        ['seo_filename', 'ILIKE', term, 'orWhere'],
        ['user_folders.name', 'ILIKE', term, 'orWhere']
      ]);
    }
    if (filters.user_id) {
      query.where('user_id', filters.user_id);
    }
    // AND-ed with the owner clause above, never grouped with it. Qualified because `search` joins
    // `user_folders`, which has its own `id`.
    if (filters.ids?.length) {
      query.whereIn('media.id', filters.ids);
    }
    if (filters.folder_id) {
      const filter = filters.folder_id;
      const isNumber = typeof filter === 'number';
      if (filters.with_unfiled) {
        // The root also shows media that never got a folder (uploads from before folders, races).

        query.whereGroup([
          ['folder_id', isNumber ? '=' : 'IN', filter, 'where'],
          ['folder_id', 'IS', null, 'orWhere'],
        ]);
      } else {
        if (isNumber) query.where('folder_id', filter);
        else query.whereIn('folder_id', filter)
      }
    }
    if (!compact) {
      // Non-compact lists are the public ones (landing value pillars, the anonymous
      // `GET /media`): never show work by a banned, deactivated or pending-deletion account,
      // with or without a `user_id`. Only the non-compact query joins `users`.
      query
        .where('users.banned', '=', false)
        .where('users.is_active', '=', true)
        .where('users.deletion_requested_at', 'IS', null);
    }
    if (filters.shape) {
      query.where('shape', filters.shape);
    }

    if (filters.media_type) {
      query.where('media_type', filters.media_type);
    }

    if (typeof filters.is_active === 'boolean') {
      query.where('is_active', filters.is_active);
    }

    if (typeof filters.is_featured === 'boolean') {
      query.where('is_featured', filters.is_featured);
    }

    if (typeof filters.is_value_pillars === 'boolean') {
      query.where('is_value_pillars', filters.is_value_pillars);
    }

    if (typeof filters.is_highlight === 'boolean') {
      query.where('is_highlight', filters.is_highlight);
    }

    // `blocked` is a boolean filter in DTOs, but the DB uses `blocked_at`.
    if (typeof filters.blocked === 'boolean') {
      if (filters.blocked) {
        query.where('blocked_at', 'IS NOT', null);
      } else {
        query.where('blocked_at', 'IS', null);
      }
    }

    // `completed` asks one question - "does this media have an asset it is safe to show?" - and
    // `completed_at` is the single column that answers it. Nothing else is consulted here on
    // purpose.
    //
    // What makes that column trustworthy is that exactly one writer sets it: the media
    // processor's success commit, in the same UPDATE as the compressed bytes. Every failure path
    // clears it, a job that will be retried leaves it alone, and the jobs that merely park a row
    // in UPDATING / GENERATING_METADATA never touch it - so an edit or a metadata run on a
    // finished media keeps its timestamp and keeps showing, mid-flight and all.
    //
    // `status` cannot answer it. It is a lifecycle position, not a verdict: it defaulted to
    // COMPLETED for every row predating the column, and a job unrelated to the upload could hand
    // a row back as COMPLETED without knowing whether an asset was ever produced. Both holes are
    // closed now (see `restoreStatus` and the `media_completed_has_completed_at` constraint),
    // which is what makes the timestamp safe to filter on directly.
    //
    // The trade is deliberate: a FIRST upload still in flight has no timestamp yet and does not
    // come back here. It has no asset to render either - callers that want to show it as
    // processing ask for `completed: false, failed: false` below instead.
    if (typeof filters.completed === 'boolean') {
      if (filters.completed) {
        query.where('completed_at', 'IS NOT', null);
      } else {
        query.where('completed_at', 'IS', null);
      }
    }
    // `status` is safe here, unlike for `completed`: FAILED is only ever written by a failure
    // path, so it is a verdict rather than a lifecycle position. With `completed: false` this is
    // how the atelier finds first uploads still processing after a reload.
    if (typeof filters.failed === 'boolean') {
      query.where('status', filters.failed ? '=' : '!=', 'FAILED');
    }
    return query;
  }

  async applyFilters(
    filters: MediaIndexRequest,
    query: QueryBuilder,
    compact = true,
  ): Promise<QueryBuilder> {
    this.applyWhereFilters(filters, query, compact);
    query.select([
      ...(compact ? this.COLUMNS : this.COLUMNS_WITH_USER),
      ...this.LOCATION_COLUMNS,
      ...(filters.with_usage_counts ? MediaRepository.USAGE_COUNT_COLUMNS : []),
      ...(filters.with_categories && compact ? [this.categoriesColumn()] : []),
    ]);

    // Before `handleOffsetPagination`, which appends the primary key as a tiebreaker: ordered
    // after it, the sort would only ever break ties between ids and never take effect.
    const orderBy = filters.order_by || DEFAULT_MEDIA_ORDER_BY;
    const order = filters.order || 'DESC';
    // Only `seo_generated_at` is nullable. Media that never had metadata generated counts as the
    // oldest: first when sorting oldest first (the ones most in need of it), last when sorting
    // newest first. Postgres defaults to the opposite on both, so it is spelled out.
    query.orderBy(
      orderBy,
      order,
      orderBy === 'seo_generated_at' ? { nulls: order === 'ASC' ? 'FIRST' : 'LAST' } : {},
    );
    this.requestService.pagination =
      await this.handleOffsetPagination(query, filters);
    return query;
  }

  /**
   * Matching media in each requested subtree, at any depth. The page doesn't affect these totals;
   * folders without matches have no entry in the map.
   */
  async countByFolders(
    userId: number,
    folderIds: number[],
    filters: MediaIndexRequest,
  ): Promise<Map<number, number>> {
    const counts = new Map<number, number>();
    if (folderIds.length === 0) {
      return counts;
    }

    // One row per folder/root pair: `UNION` deduplicates cycles while keeping overlapping requested
    // roots independent, and the walk continues through the entire owner-scoped subtree.
    const tree = await Query.raw(
      `WITH RECURSIVE tree(folder_id, root_id) AS (
         SELECT id, id
         FROM ${TABLES_ENUM.USER_FOLDERS}
         WHERE user_id = $1 AND id = ANY($2::int[])
         UNION
         SELECT f.id, t.root_id
         FROM ${TABLES_ENUM.USER_FOLDERS} f
         JOIN tree t ON f.folder_id = t.folder_id
         WHERE f.user_id = $1
       )
       SELECT folder_id, root_id FROM tree`,
      [userId, folderIds],
    );
    const rootsByFolder = new Map<number, number[]>();
    for (const row of rawRows<{ folder_id: number | string; root_id: number | string }>(tree)) {
      const id = Number(row.folder_id);
      const roots = rootsByFolder.get(id) ?? [];
      roots.push(Number(row.root_id));
      rootsByFolder.set(id, roots);
    }
    if (rootsByFolder.size === 0) return counts;

    const query = this.query()
      .rawSelect('media.folder_id, COUNT(*) AS media_count')
      .whereIn('folder_id', [...rootsByFolder.keys()])
      .groupBy('folder_id');
    this.applyWhereFilters({ ...filters, user_id: userId, folder_id: undefined }, query);

    const rows = await query.get<{ folder_id: number | string; media_count: number | string }[]>();
    for (const row of rows ?? []) {
      const mediaCount = Number(row.media_count);
      for (const rootId of rootsByFolder.get(Number(row.folder_id)) ?? []) {
        counts.set(rootId, (counts.get(rootId) ?? 0) + mediaCount);
      }
    }
    return counts;
  }

  /**
   * The folder an upload is filed in: the user's folder `publicId` when it is theirs, else their
   * root, which is created here if they never opened the library (same no-op-on-conflict insert
   * as `UserFoldersRepository.createRoot`, so concurrent uploads can't make two).
   */
  async resolveUploadFolderId(
    userId: number,
    publicId?: string,
  ): Promise<{ id: number | null; fellBackToRoot: boolean }> {
    if (publicId) {
      const result = await Query.raw(
        `SELECT id FROM ${TABLES_ENUM.USER_FOLDERS} WHERE user_id = $1 AND public_id = $2 LIMIT 1`,
        [userId, publicId],
      );
      const row = rawRows<{ id: number }>(result)[0];
      if (row) return { id: Number(row.id), fellBackToRoot: false };
    }

    // Insert (a no-op when it exists), then read in a separate statement: a single CTE can't see
    // the row a concurrent upload just inserted, and would come back empty.
    await Query.raw(
      `INSERT INTO ${TABLES_ENUM.USER_FOLDERS} (name, is_root, user_id)
       VALUES ('root', true, $1)
       ON CONFLICT (user_id) WHERE is_root DO NOTHING`,
      [userId],
    );
    const result = await Query.raw(
      `SELECT id FROM ${TABLES_ENUM.USER_FOLDERS} WHERE user_id = $1 AND is_root LIMIT 1`,
      [userId],
    );
    const root = rawRows<{ id: number }>(result)[0];
    return { id: root ? Number(root.id) : null, fellBackToRoot: Boolean(publicId) };
  }

  /**
   * Parks an idle media of the user's in UPDATING in one conditional statement, so of two
   * concurrent edits only one wins. False when the row is busy (`MediaHelper.isLoading`),
   * tombstoned or not theirs.
   */
  async claimForUpdate(id: number, userId: number): Promise<boolean> {
    const busy = ENUMS.MEDIA_STATUS.filter((status) => MediaHelper.isLoading({ status }));
    const result = await this.query()
      .where('id', '=', id)
      .where('user_id', '=', userId)
      .where('requested_to_delete_at', 'IS', null)
      .whereNotIn('status', busy)
      .update(['status'], ['UPDATING']);
    return Number(result?.rowCount ?? 0) > 0;
  }

  /**
   * Takes the next video cover sequence number for the user's finished, idle video in one
   * conditional statement, and returns it (the job carries it as `seq`). `null` when the row is
   * busy, failed, unfinished, not a video, tombstoned or not theirs, so nothing should be enqueued.
   */
  async claimCoverRequest(id: number, userId: number): Promise<number | null> {
    const busy = ENUMS.MEDIA_STATUS.filter((status) => MediaHelper.isLoading({ status }));
    const excluded = [...busy, 'FAILED'];
    const placeholders = excluded.map((_, index) => `$${index + 3}`).join(', ');
    const result = await Query.raw(
      `UPDATE ${TABLES_ENUM.MEDIA}
       SET cover_requested_seq = cover_requested_seq + 1
       WHERE id = $1
         AND user_id = $2
         AND requested_to_delete_at IS NULL
         AND media_type = 'VIDEO'
         AND completed_at IS NOT NULL
         AND status NOT IN (${placeholders})
       RETURNING cover_requested_seq`,
      [id, userId, ...excluded],
    );
    const row = rawRows<{ cover_requested_seq: number | string }>(result)[0];
    return row ? Number(row.cover_requested_seq) : null;
  }

  /**
   * Moves the user's media among `mediaIds` into `folderId`. Ids that aren't the user's are
   * skipped, not an error, so a stale selection can't touch someone else's media.
   * @returns how many rows moved.
   */
  async moveToFolder(userId: number, mediaIds: number[], folderId: number): Promise<number> {
    if (mediaIds.length === 0) {
      return 0;
    }

    const result = await this.query()
      .whereIn('id', mediaIds)
      .where('user_id', userId)
      .where('requested_to_delete_at', 'IS', null)
      .update(['folder_id'], [folderId]);
    return Number(result?.rowCount ?? 0);
  }

  /**
   * Moves everything the user has in `folderIds` into `targetFolderId`, in one statement.
   * @returns how many rows moved.
   */
  async moveFromFolders(userId: number, folderIds: number[], targetFolderId: number): Promise<number> {
    if (folderIds.length === 0) {
      return 0;
    }

    const result = await this.query()
      .whereIn('folder_id', folderIds)
      .where('user_id', userId)
      .where('requested_to_delete_at', 'IS', null)
      .update(['folder_id'], [targetFolderId]);
    return Number(result?.rowCount ?? 0);
  }

  /**
   * A first upload that never finished: no `completed_at`, never marked FAILED, and untouched for
   * `$1` hours. Both timestamps must be old so an edit or a fresh retry pushes a row out of reach.
   * Read from the database clock, like the other cleanup windows.
   */
  private static readonly STALE_PROCESSING_SQL = `completed_at IS NULL
         AND requested_to_delete_at IS NULL
         AND status <> 'FAILED'
         AND created_at < NOW() - make_interval(hours => $1::int)
         AND updated_at < NOW() - make_interval(hours => $1::int)`;

  /** Candidates for the stale-upload cleanup, oldest first. */
  async findStaleProcessing(
    olderThanHours: number,
    limit: number,
  ): Promise<Pick<Media, 'id' | 'user_id' | 'public_id'>[]> {
    const result = await Query.raw(
      `SELECT id, user_id, public_id
       FROM ${TABLES_ENUM.MEDIA}
       WHERE ${MediaRepository.STALE_PROCESSING_SQL}
       ORDER BY created_at ASC
       LIMIT $2`,
      [olderThanHours, limit],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return (Array.isArray(rows) ? rows : []).map(
      (row: { id: number; user_id: number; public_id: string }) => ({
        id: Number(row.id),
        user_id: Number(row.user_id),
        public_id: row.public_id,
      }),
    );
  }

  /**
   * Deletes the row only if it is still stale, in one statement: a job that finished, failed or
   * was retried since {@link findStaleProcessing} read it keeps its media. The removed row's owner
   * and fingerprint when it was deleted, so the caller can drop the duplicate-check cache.
   */
  async deleteIfStaleProcessing(
    id: number,
    olderThanHours: number,
  ): Promise<{ user_id: number; content_hash: string | null } | null> {
    const result = await Query.raw(
      `DELETE FROM ${TABLES_ENUM.MEDIA}
       WHERE id = $2 AND ${MediaRepository.STALE_PROCESSING_SQL}
       RETURNING user_id, content_hash`,
      [olderThanHours, id],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row) return null;
    return { user_id: Number(row.user_id), content_hash: row.content_hash ?? null };
  }

  /** Ids of every category on the media — disciplines, styles and tags. */
  async categoryIdsByMediaId(mediaId: number): Promise<number[]> {
    const result = await Query.raw(
      `SELECT mc.category_id
       FROM ${TABLES_ENUM.MEDIA_CATEGORIES} mc
       INNER JOIN ${TABLES_ENUM.MEDIA} m ON m.id = mc.media_id
       WHERE mc.media_id = $1 AND m.requested_to_delete_at IS NULL`,
      [mediaId],
    );
    const rows = rawRows<{ category_id: number }>(result);
    return rows.map((row) => row.category_id);
  }

  /**
   * The subset of `ids` an artist may put on a media: active, non-internal-only categories that
   * are neither TAGS nor JOURNAL. Anything else — unknown ids, deactivated categories, admin-only
   * categories, journal taxonomy, or tags (the AI's) — is dropped, so a hand-built request cannot
   * attach what the picker would never offer.
   */
  async selectableCategoryIds(ids: number[]): Promise<number[]> {
    if (!ids.length) return [];
    const rows = await Query.table(TABLES_ENUM.CATEGORIES)
      .select(['id', 'type'])
      .whereIn('id', ids)
      .where('is_active', '=', true)
      .where('is_internal_only', '=', false)
      .get<{ id: number; type: string }[]>();
    const selectable = new Set(
      rows
        .filter((row) => row.type !== 'TAGS' && row.type !== 'JOURNAL')
        .map((row) => row.id),
    );
    // Keeps the caller's order, which is the order they were picked in.
    return ids.filter((id) => selectable.has(id));
  }

  /**
   * Media types of the owner's rows waiting on a metadata job. Their credits are only counted as
   * consumed once the job has written its usage row, so until then they must be reserved.
   */
  async findGeneratingMetadataTypes(userId: number): Promise<Pick<MediaSchema, 'media_type'>[]> {
    return await this.query()
      .select(['media_type'])
      .where('user_id', '=', userId)
      .where('status', '=', 'GENERATING_METADATA')
      .where('requested_to_delete_at', 'IS', null)
      .get<Pick<MediaSchema, 'media_type'>[]>();
  }

  async hasLiveMedia(userId: number): Promise<boolean> {
    return this.query()
      .where('user_id', '=', userId)
      .where('requested_to_delete_at', 'IS', null)
      .exists();
  }

  /** Conditional reservation; a concurrent tombstone wins and cannot be status-restored. */
  async reserveMetadataGeneration(mediaId: number): Promise<boolean> {
    const result = await this.query()
      .where('id', '=', mediaId)
      .where('requested_to_delete_at', 'IS', null)
      .update(['status'], ['GENERATING_METADATA']);
    return Number(result?.rowCount ?? 0) > 0;
  }

  /** {@link findManyByIds} plus each row's picked `categories`, for a batch edit. */
  async findManyByIdsWithCategories(ids: number[]): Promise<Media[]> {
    if (!ids.length) return [];
    const results = await this.withLocation(
      this.query()
        .select([...this.COLUMNS, ...this.LOCATION_COLUMNS, this.categoriesColumn()])
        .whereIn('media.id', ids)
        .where('media.requested_to_delete_at', 'IS', null),
    ).get<(MediaSchema & MediaUsageCountRow)[]>();
    return results.map((result) => ({
      ...this.formatMedia(result),
      categories: result.categories ?? [],
    }));
  }

  /**
   * Writes the same columns onto the owner's rows in one statement; `null` clears a column. Ids that
   * are not theirs match nothing, so a caller that already checked ownership cannot spill the edit
   * onto someone else's media.
   */
  async updateFieldsByIds(
    ids: number[],
    userId: number,
    fields: Partial<Pick<MediaSchema, 'title' | 'location_id' | 'is_active'>>,
  ): Promise<void> {
    const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
    if (!ids.length || !entries.length) return;
    await this.query()
      .whereIn('id', ids)
      .where('user_id', '=', userId)
      .where('requested_to_delete_at', 'IS', null)
      .update(
        entries.map(([column]) => column),
        entries.map(([, value]) => value),
      );
  }

  /**
   * Lean SEO-only read for `generateMetadata`: media SEO localized to the request language
   * (COALESCE translation → main-row EN fallback) + owner username + thumbnail + visibility flags.
   */
  async getSeoMetadataByPublicId(publicId: string): Promise<MediaSeoRow | null> {
    const lang = this.requestService.language ?? DEFAULT_LANGUAGE;
    const result = await Query.raw(
      `SELECT m.thumbnail, m.title, m.description, u.username,
              (${BaseMediaRepository.PUBLIC_MEDIA_PREDICATE}) AS is_public,
              (${BaseMediaRepository.INDEXABLE_MEDIA_PREDICATE}) AS is_indexable,
              COALESCE(${BaseMediaRepository.nonBlankSql('mt.seo_title')}, m.seo_title) AS seo_title,
              COALESCE(${BaseMediaRepository.nonBlankSql('mt.seo_description')}, m.seo_description) AS seo_description
       FROM ${TABLES_ENUM.MEDIA} m
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = m.user_id
       LEFT JOIN ${TABLES_ENUM.MEDIA_TRANSLATIONS} mt
         ON mt.media_id = m.id AND mt.language_code = $1
        WHERE m.public_id = $2 AND m.requested_to_delete_at IS NULL
        LIMIT 1`,
      [lang, publicId],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    const row = (Array.isArray(rows) ? rows : [])[0] as MediaSeoRow | undefined;
    if (!row) return null;
    return {
      title: row.title ?? null,
      description: row.description ?? null,
      seo_title: row.seo_title ?? null,
      seo_description: row.seo_description ?? null,
      thumbnail: row.thumbnail ?? null,
      username: row.username,
      is_public: Boolean(row.is_public),
      is_indexable: Boolean(row.is_indexable),
    };
  }

  /** Read the tombstone at the end of a cached metadata read, before signing its cached image. */
  async isTombstonedByPublicId(publicId: string): Promise<boolean> {
    return this.query()
      .where('public_id', '=', publicId)
      .where('requested_to_delete_at', 'IS NOT', null)
      .exists();
  }

  /**
   * The media's SEO fields in the request language (media_translations), or null when the request
   * is in the default language or that language has no row. The main row holds the English SEO,
   * so callers keep it as the fallback.
   */
  async getSeoTranslation(mediaId: number): Promise<MediaSeoTranslationRow | null> {
    const lang = this.requestService.language ?? DEFAULT_LANGUAGE;
    if (lang === DEFAULT_LANGUAGE) return null;
    const result = await Query.raw(
      `SELECT seo_title, seo_description, seo_alt
       FROM ${TABLES_ENUM.MEDIA_TRANSLATIONS}
       WHERE media_id = $1 AND language_code = $2
         AND EXISTS (SELECT 1 FROM ${TABLES_ENUM.MEDIA} m WHERE m.id = $1 AND m.requested_to_delete_at IS NULL)
       LIMIT 1`,
      [mediaId, lang],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return ((Array.isArray(rows) ? rows : [])[0] as MediaSeoTranslationRow | undefined) ?? null;
  }

  /**
   * The media's keywords: its disciplines / art styles (picked by the artist, or by the AI when they
   * picked none) followed by its content TAGS, localized to the request language (COALESCE
   * translation → main-row English name). Used for JSON-LD keywords.
   *
   * The classification leads because it is the strongest signal of what the work is ("Analog
   * Photography"), and it used to be left out — only the tags ever reached the page.
   */
  async getTagsByMediaId(mediaId: number): Promise<string[]> {
    const lang = this.requestService.language ?? DEFAULT_LANGUAGE;
    const result = await Query.raw(
      `SELECT COALESCE(ct.name, c.name) AS name
       FROM ${TABLES_ENUM.MEDIA_CATEGORIES} mc
       INNER JOIN ${TABLES_ENUM.CATEGORIES} c
         ON c.id = mc.category_id AND c.is_active = true
       LEFT JOIN ${TABLES_ENUM.CATEGORY_TRANSLATIONS} ct
         ON ct.category_id = c.id AND ct.language_code = $1
       WHERE mc.media_id = $2
         AND EXISTS (SELECT 1 FROM ${TABLES_ENUM.MEDIA} m WHERE m.id = $2 AND m.requested_to_delete_at IS NULL)
       ORDER BY (c.type = 'TAGS'), c.id`,
      [lang, mediaId],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return (Array.isArray(rows) ? rows : [])
      .map((r) => (r as { name?: string | null }).name)
      .filter((n): n is string => !!n);
  }
}

type MediaSeoTranslationRow = {
  seo_title: string | null;
  seo_description: string | null;
  seo_alt: string | null;
};

type MediaSeoRow = {
  title: string | null;
  description: string | null;
  seo_title: string | null;
  seo_description: string | null;
  thumbnail: string | null;
  username: string;
  /** Reachable by visitors (`PUBLIC_MEDIA_PREDICATE`). */
  is_public: boolean;
  /** Same rule as the sitemap (`INDEXABLE_MEDIA_PREDICATE`): public AND has text to show. */
  is_indexable: boolean;
};
