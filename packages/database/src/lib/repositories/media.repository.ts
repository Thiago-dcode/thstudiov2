import { ENUMS, TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { artistShareReadySql } from '@repo/common-lib/utils/artist-share-ready';
import { sitemapImagePathSql } from '@repo/common-lib/utils/sitemap-image-sql';
import { MediaSeoTranslation } from '@repo/common-lib/types/ai';
import {
  MediaLocationJoinColumns,
  MediaLocationJoinSchema,
  MediaSchema,
  MediaSchemaColumns,
  MediaWithUserSchema,
  MediaWithUserSchemaColumns,
} from '@repo/common-lib/schemas/media';
import {
  CreateMediaInput,
  UpdateMediaInternalInput,
  Media,
  MediaLocation,
  MediaWithUser,
} from '@repo/common-lib/types/media';
import { Join, SqlValue } from '@repo/common-lib/types/database';
import { MediaHelper } from '@repo/common-lib/utils/media';
import { DbException } from '../exceptions';
import { ADVISORY_LOCK_NAMESPACE } from '../client/advisory-lock-namespaces';
import { Query } from '../facades';
import { BaseRepository } from './base.repository';
import { QueryBuilder } from '../builder/queryBuilder';

export type MediaDeletionRecord = Pick<MediaSchema, 'id' | 'user_id' | 'public_id' | 'requested_to_delete_at' | 'content_hash'>;

export type MediaDeleteCandidate = Pick<MediaSchema, 'id' | 'user_id' | 'public_id' | 'delete_tries'> & {
  user_public_id: string;
};

/** The columns a committed video cover change writes ({@link MediaRepository.applyVideoCover}). */
export type VideoCoverColumns = Partial<
  Pick<
    MediaSchema,
    'thumbnail' | 'previews' | 'thumbnail_bytes' | 'previews_bytes' | 'thumbnail_time_seconds' | 'shape' | 'aspect_ratio'
  >
>;

/** The video cover sequence: the latest pick the api accepted, and the latest the worker committed. */
export type MediaCoverSeq = { requested: number; applied: number };

function rawRows<T>(result: any): T[] {
  const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
  return Array.isArray(rows) ? rows as T[] : [];
}

/**
 * Nest-free media repository for API subclasses and workers.
 * HTTP-only methods (getAll, SEO locale reads) live on the API subclass.
 */
export class MediaRepository extends BaseRepository {
  protected readonly COLUMNS: MediaSchemaColumns[] = [
    'media.id',
    'media.public_id',
    'media.title',
    'media.description',
    'media.bytes',
    'media.thumbnail_bytes',
    'media.thumbnail',
    'media.previews',
    'media.previews_bytes',
    'media.video_preview',
    'media.video_preview_bytes',
    'media.thumbnail_time_seconds',
    'media.url',
    'media.is_featured',
    'media.is_value_pillars',
    'media.is_highlight',
    'media.blocked_at',
    'media.shape',
    'media.aspect_ratio',
    'media.compression_level',
    'media.media_type',
    'media.extension',
    'media.is_active',
    'media.status',
    'media.completed_at',
    'media.failed_reason',
    'media.seo_alt',
    'media.seo_title',
    'media.seo_description',
    'media.seo_filename',
    'media.seo_generated_at',
    'media.location_id',
    'media.folder_id',
    'media.requested_to_delete_at',
    'media.delete_tries',
    'media.delete_last_attempt_at',
    'media.user_id',
    'media.created_at',
    'media.updated_at',
  ] as const;

  protected readonly COLUMNS_WITH_USER: MediaWithUserSchemaColumns[] = [
    ...this.COLUMNS,
    'users.id as u_id',
    'users.username',
    'users.name',
    'users.surname',
  ];

  /** Selected alongside {@link LOCATION_JOIN}; {@link formatMedia} folds them into `location`. */
  protected readonly LOCATION_COLUMNS: MediaLocationJoinColumns[] = [
    'locations.id as l_id',
    'locations.formatted as l_formatted',
    'locations.name as l_name',
  ];

  /** LEFT: most media have no location, and they must still come back. */
  protected static readonly LOCATION_JOIN: Join = {
    type: 'LEFT',
    localColumn: 'location_id',
    foreignTable: TABLES_ENUM.LOCATIONS,
    foreignColumn: 'id',
  };

  /** Adds the place to a media read. Pair with {@link LOCATION_COLUMNS} in the select. */
  protected withLocation(query: QueryBuilder): QueryBuilder {
    const { localColumn, foreignTable, foreignColumn, type } = MediaRepository.LOCATION_JOIN;
    query.join(localColumn, foreignTable, foreignColumn, type);
    return query;
  }

  constructor() {
    super('media');
  }

  static instance() {
    return new MediaRepository();
  }

  async findById(id: number): Promise<MediaWithUser> {
    const result = await this.withLocation(
      this.query()
        .select([...this.COLUMNS_WITH_USER, ...this.LOCATION_COLUMNS])
        .where('media.id', '=', id)
        .where('media.requested_to_delete_at', 'IS', null)
        .join('user_id', 'users', 'id'),
    ).first<MediaWithUserSchema & MediaLocationJoinSchema>();
    if (!result) {
      throw new DbException('Media not found with id ' + id, 404);
    }
    return this.formatMediaWithUser(result);
  }

  async findByUserId(userId: number): Promise<Media[]> {
    const results = await this.withLocation(
      this.query()
        .select([...this.COLUMNS, ...this.LOCATION_COLUMNS])
        .where('media.user_id', '=', userId)
        .where('media.requested_to_delete_at', 'IS', null),
    ).get<(MediaSchema & MediaLocationJoinSchema)[]>();
    return results.map((result) => this.formatMedia(result));
  }

  async findManyByIds(ids: number[]): Promise<Media[]> {
    if (!ids.length) return [];
    // With the place: update notifications carry these rows, and a payload without `location`
    // would leave the client showing the place from before the edit.
    const results = await this.withLocation(
      this.query()
        .select([...this.COLUMNS, ...this.LOCATION_COLUMNS])
        .whereIn('media.id', ids)
        .where('media.requested_to_delete_at', 'IS', null),
    ).get<(MediaSchema & MediaLocationJoinSchema)[]>();
    return results.map((result) => this.formatMedia(result));
  }

  async findOneByColumn(
    column: keyof MediaSchema,
    value: any,
  ): Promise<MediaWithUser | null> {
    const result = await this.withLocation(
      this.query()
        .select([...this.COLUMNS_WITH_USER, ...this.LOCATION_COLUMNS])
        .where(column, '=', value)
        .where('media.requested_to_delete_at', 'IS', null)
        .join('user_id', 'users', 'id'),
    ).first<MediaWithUserSchema & MediaLocationJoinSchema>();
    if (!result) return null;
    return this.formatMediaWithUser(result);
  }

  /**
   * Column values as the driver can bind them.
   *
   * `previews` is the one column that cannot go over the wire as-is: it is `jsonb`, and
   * node-postgres binds a JS array as a Postgres ARRAY literal (`{a,b}`), which jsonb rejects.
   * So it travels as JSON text, exactly as `layout_config.config` does. No `::jsonb` cast is
   * needed on an INSERT or UPDATE — Postgres infers the parameter's type from the target
   * column — which is why the cast only appears on that repository's `VALUES`/`EXCLUDED` write.
   *
   * Public so the seeds can write media rows through the same conversion.
   */
  static toRow(data: Partial<MediaSchema>): Record<string, SqlValue> {
    const row: Record<string, SqlValue> = {};
    for (const [column, value] of Object.entries(data)) {
      row[column] =
        column === 'previews' && Array.isArray(value)
          ? JSON.stringify(value)
          : (value as SqlValue);
    }
    return row;
  }

  async create(data: CreateMediaInput): Promise<Media> {
    const result = await super._create<MediaSchema & MediaLocationJoinSchema>(
      MediaRepository.toRow(data),
      {
        select: [...this.COLUMNS, ...this.LOCATION_COLUMNS],
        join: [MediaRepository.LOCATION_JOIN],
      },
    );
    return this.formatMedia(result);
  }

  async updateById(id: number, data: UpdateMediaInternalInput): Promise<Media> {
    const row = MediaRepository.toRow(data);
    const columns = Object.keys(row);
    const values = Object.values(row);
    await this.query()
      .where('id', '=', id)
      .where('requested_to_delete_at', 'IS', null)
      .update(columns, values);
    // Read back with the place joined: an edit that changed the location must return the new one.
    const result = await this.withLocation(
      this.query()
        .select([...this.COLUMNS, ...this.LOCATION_COLUMNS])
        .where('media.id', '=', id)
        .where('media.requested_to_delete_at', 'IS', null),
    ).first<MediaSchema & MediaLocationJoinSchema>();
    return this.formatMedia(result);
  }

  /**
   * Releases a row that an update or metadata job parked in UPDATING / GENERATING_METADATA,
   * handing it back to the status {@link MediaHelper.restingStatus} says it has earned.
   *
   * The row is read here rather than taken from the caller on purpose: those jobs run for
   * seconds to minutes, and the media processor may have committed (or failed) the upload in the
   * meantime. Restoring from the snapshot the job started with would overwrite that with stale
   * news. Returns null when the media was deleted while the job ran.
   */
  async restoreStatus(id: number): Promise<Media | null> {
    const current = await this.findOneByColumn('id', id);
    if (!current) return null;
    return this.updateById(id, { status: MediaHelper.restingStatus(current) });
  }

  async deleteById(id: number): Promise<void> {
    await this.query().where('id', '=', id).delete();
  }

  /**
   * Bytes the user's live media occupy in storage, summed from the rows themselves with the same
   * arithmetic as {@link MediaHelper.storageBytes}. Unlike `user_extra_data.storage_used_mb`, which a
   * queued job refreshes after the fact, this is current as of the last commit — which is what a
   * quota check made under {@link MediaRepository.withStorageLock} needs.
   *
   * `exceptId` leaves one row out: the media being completed, whose own bytes are the "incoming" size.
   */
  async sumStorageBytes(userId: number, exceptId?: number): Promise<number> {
    const result = await Query.raw(
      `SELECT COALESCE(SUM(
          COALESCE(bytes, 0)
          + COALESCE(previews_bytes, thumbnail_bytes, 0)
          + COALESCE(video_preview_bytes, 0)
        ), 0) AS total
       FROM ${TABLES_ENUM.MEDIA}
       WHERE user_id = $1 AND deleted_at IS NULL AND ($2::int IS NULL OR id <> $2::int)`,
      [userId, exceptId ?? null],
    );
    return Number(rawRows<{ total: string | number }>(result)[0]?.total ?? 0);
  }

  /**
   * Runs `fn` in a transaction that holds the user's storage lock: another `withStorageLock` for the
   * same user waits until this one commits or rolls back, then sees what it saved. Different users
   * never wait for each other.
   *
   * Use it for the short "read usage → compare with the plan → write" step only; do the slow work
   * (downloads, encoding, uploads) before taking it. See {@link Client.transaction} for the rules
   * about what runs inside.
   */
  async withStorageLock<T>(userId: number, fn: () => Promise<T>): Promise<T> {
    return await Query.transaction(async (query) => {
      // The two-int form keeps this lock in its own namespace, apart from any other advisory lock.
      await query.raw('SELECT pg_advisory_xact_lock($1::int, $2::int)', [ADVISORY_LOCK_NAMESPACE.STORAGE, userId]);
      return await fn();
    });
  }

  /**
   * Runs `fn` while holding this media's session-level advisory lock (namespace
   * `ADVISORY_LOCK_NAMESPACE.MEDIA`), or throws `AdvisoryLockBusyError` without running it when
   * another session holds it. The worker's jobs layer wraps every media job in it, so two jobs for
   * one media never interleave. `fn` is not in a transaction; {@link withStorageLock} may be taken
   * inside it (never the other way round).
   */
  async withMediaLock<T>(mediaId: number, fn: () => Promise<T>): Promise<T> {
    return await Query.withAdvisoryLock(ADVISORY_LOCK_NAMESPACE.MEDIA, mediaId, fn);
  }

  /** The video cover sequence of a live media, or `null` when it is missing or tombstoned. */
  async findCoverSeq(id: number): Promise<MediaCoverSeq | null> {
    const result = await Query.raw(
      `SELECT cover_requested_seq, cover_applied_seq
       FROM ${TABLES_ENUM.MEDIA}
       WHERE id = $1 AND requested_to_delete_at IS NULL
       LIMIT 1`,
      [id],
    );
    const row = rawRows<{ cover_requested_seq: number | string; cover_applied_seq: number | string }>(result)[0];
    if (!row) return null;
    return { requested: Number(row.cover_requested_seq), applied: Number(row.cover_applied_seq) };
  }

  /**
   * Commits a re-extracted video cover in one conditional `UPDATE`: only while the row is live,
   * still points at `expectedThumbnail` and is not busy ({@link MediaHelper.isLoading}). With a
   * `seq`, it also requires `cover_requested_seq = seq` and stamps `cover_applied_seq = seq`, so a
   * superseded pick can never overwrite a newer one. `seq: null` (jobs queued before the sequence
   * existed) skips both.
   *
   * Returns the re-read media, or `null` when no row matched (the caller retries and re-classifies).
   */
  async applyVideoCover(
    id: number,
    guard: { expectedThumbnail: string; seq: number | null },
    data: VideoCoverColumns,
  ): Promise<Media | null> {
    const row = MediaRepository.toRow(data);
    const values: unknown[] = [];
    const bind = (value: unknown) => {
      values.push(value);
      return `$${values.length}`;
    };

    const sets = Object.entries(row).map(([column, value]) => `${column} = ${bind(value)}`);
    if (guard.seq !== null) sets.push(`cover_applied_seq = ${bind(guard.seq)}`);
    if (!sets.length) throw new DbException('applyVideoCover needs at least one column to write');

    const busy = ENUMS.MEDIA_STATUS.filter((status) => MediaHelper.isLoading({ status }));
    const where = [
      `id = ${bind(id)}`,
      'requested_to_delete_at IS NULL',
      `thumbnail = ${bind(guard.expectedThumbnail)}`,
      `status NOT IN (${busy.map((status) => bind(status)).join(', ')})`,
    ];
    if (guard.seq !== null) where.push(`cover_requested_seq = ${bind(guard.seq)}`);

    const result = await Query.raw(
      `UPDATE ${TABLES_ENUM.MEDIA} SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`,
      values as Parameters<typeof Query.raw>[1],
    );
    if (Number(result?.rowCount ?? 0) === 0) return null;

    const updated = await this.withLocation(
      this.query()
        .select([...this.COLUMNS, ...this.LOCATION_COLUMNS])
        .where('media.id', '=', id)
        .where('media.requested_to_delete_at', 'IS', null),
    ).first<MediaSchema & MediaLocationJoinSchema>();
    return updated ? this.formatMedia(updated) : null;
  }

  /** The deletion workflow's private projection; public formatters never serialize these fields. */
  async findDeletionRecordById(id: number): Promise<MediaDeletionRecord | null> {
    const result = await Query.raw(
      `SELECT id, user_id, public_id, requested_to_delete_at, content_hash
       FROM ${TABLES_ENUM.MEDIA} WHERE id = $1 LIMIT 1`,
      [id],
    );
    const row = rawRows<MediaDeletionRecord>(result)[0];
    return row ? this.formatDeletionRecord(row) : null;
  }

  /** The deletion workflow's private projection for batch prevalidation (includes tombstones). */
  async findDeletionRecordsByIds(ids: number[]): Promise<MediaDeletionRecord[]> {
    if (!ids.length) return [];
    const result = await Query.raw(
      `SELECT id, user_id, public_id, requested_to_delete_at, content_hash
       FROM ${TABLES_ENUM.MEDIA} WHERE id = ANY($1::int[])`,
      [ids],
    );
    return rawRows<MediaDeletionRecord>(result).map((row) => this.formatDeletionRecord(row));
  }

  /** Atomically tombstone one media and initialize its failed-attempt count. */
  async markForDeletion(id: number): Promise<{ media: MediaDeletionRecord; newly_marked: boolean } | null> {
    const result = await Query.raw(
      `UPDATE ${TABLES_ENUM.MEDIA}
       SET requested_to_delete_at = NOW(), delete_tries = 0, delete_last_attempt_at = NOW()
       WHERE id = $1 AND requested_to_delete_at IS NULL
       RETURNING id, user_id, public_id, requested_to_delete_at, content_hash`,
      [id],
    );
    const marked = rawRows<MediaDeletionRecord>(result)[0];
    if (marked) return { media: this.formatDeletionRecord(marked), newly_marked: true };

    const existing = await this.findDeletionRecordById(id);
    return existing ? { media: existing, newly_marked: false } : null;
  }

  /** A bounded, due-time-ordered scan; tombstones remain candidates regardless of retry count. */
  async findDueDeletionCandidates(limit: number): Promise<MediaDeleteCandidate[]> {
    const result = await Query.raw(
      `SELECT m.id, m.user_id, m.public_id, u.public_id AS user_public_id, m.delete_tries
       FROM ${TABLES_ENUM.MEDIA} m
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = m.user_id
       WHERE m.requested_to_delete_at IS NOT NULL
       ORDER BY m.delete_last_attempt_at ASC, m.id ASC
       LIMIT $1`,
      [limit],
    );
    return rawRows<MediaDeleteCandidate>(result).map((row) => ({
      id: Number(row.id),
      user_id: Number(row.user_id),
      public_id: row.public_id,
      user_public_id: row.user_public_id,
      delete_tries: Number(row.delete_tries),
    }));
  }

  /** Atomically increment one failed final-delete attempt and identify only the 3rd transition. */
  async incrementDeleteTries(id: number): Promise<{ delete_tries: number; threshold_reached: boolean } | null> {
    const result = await Query.raw(
      `UPDATE ${TABLES_ENUM.MEDIA}
       SET delete_tries = delete_tries + 1, delete_last_attempt_at = NOW()
       WHERE id = $1 AND requested_to_delete_at IS NOT NULL
       RETURNING delete_tries`,
      [id],
    );
    const row = rawRows<{ delete_tries: number | string }>(result)[0];
    if (!row) return null;
    const delete_tries = Number(row.delete_tries);
    return { delete_tries, threshold_reached: delete_tries === 3 };
  }

  /** Advance a skipped tombstone's fair-scan cursor without counting a failed delete attempt. */
  async touchDeleteLastAttemptAt(id: number): Promise<boolean> {
    const result = await Query.raw(
      `UPDATE ${TABLES_ENUM.MEDIA}
       SET delete_last_attempt_at = NOW()
       WHERE id = $1 AND requested_to_delete_at IS NOT NULL
       RETURNING id`,
      [id],
    );
    return rawRows(result).length > 0;
  }

  /** Remove a tombstoned row only after storage deletion has succeeded. */
  async deleteTombstoneById(id: number): Promise<boolean> {
    const result = await Query.raw(
      `DELETE FROM ${TABLES_ENUM.MEDIA}
       WHERE id = $1 AND requested_to_delete_at IS NOT NULL
       RETURNING id`,
      [id],
    );
    return rawRows(result).length > 0;
  }

  private formatDeletionRecord(row: MediaDeletionRecord): MediaDeletionRecord {
    return {
      id: Number(row.id),
      user_id: Number(row.user_id),
      public_id: row.public_id,
      requested_to_delete_at: row.requested_to_delete_at,
      content_hash: row.content_hash ?? null,
    };
  }

  /** How many of the user's media are live artworks ({@link MediaHelper.isCompleted}: COMPLETED, not blocked). */
  async countCompletedByUser(userId: number): Promise<number> {
    return await this.query()
      .where('user_id', '=', userId)
      .where('requested_to_delete_at', 'IS', null)
      .where('status', '=', 'COMPLETED')
      .where('completed_at', 'IS NOT', null)
      .where('blocked_at', 'IS', null)
      .count();
  }

  /**
   * Whether the owner already holds a live media (not tombstoned) with this content fingerprint.
   * A missing or empty fingerprint never matches: uploads without one are not deduplicated.
   */
  async isMediaOwnerDuplicated(userId: number, contentHash: string | null | undefined): Promise<boolean> {
    if (!contentHash) return false;
    const count = await this.query()
      .where('user_id', '=', userId)
      .where('content_hash', '=', contentHash)
      .where('requested_to_delete_at', 'IS', null)
      .count();
    return count > 0;
  }

  /** Ids of the owner's live media with this fingerprint, oldest first. Empty when none or no fingerprint. */
  async findOwnerIdsByContentHash(userId: number, contentHash: string | null | undefined): Promise<number[]> {
    if (!contentHash) return [];
    const rows = await this.query()
      .select(['media.id'])
      .where('media.user_id', '=', userId)
      .where('media.content_hash', '=', contentHash)
      .where('media.requested_to_delete_at', 'IS', null)
      .get<{ id: number }[]>();
    return rows.map((row) => Number(row.id)).sort((a, b) => a - b);
  }

  /**
   * The owner's oldest live media with this fingerprint, or `null`. A replacing upload updates this
   * row in place, so its id and public id (and so its URLs) survive the replace.
   */
  async findLiveOwnerMediaByContentHash(
    userId: number,
    contentHash: string | null | undefined,
  ): Promise<{ id: number; public_id: string } | null> {
    if (!contentHash) return null;
    const rows = await this.query()
      .select(['media.id', 'media.public_id'])
      .where('media.user_id', '=', userId)
      .where('media.content_hash', '=', contentHash)
      .where('media.requested_to_delete_at', 'IS', null)
      .get<{ id: number; public_id: string }[]>();
    if (!rows.length) return null;
    const oldest = rows.reduce((a, b) => (Number(b.id) < Number(a.id) ? b : a));
    return { id: Number(oldest.id), public_id: oldest.public_id };
  }

  /** The fingerprints among `hashes` that the owner already holds live, in one query. */
  async findOwnerContentHashes(userId: number, hashes: string[]): Promise<string[]> {
    if (!hashes.length) return [];
    const result = await Query.raw(
      `SELECT DISTINCT content_hash
       FROM ${TABLES_ENUM.MEDIA}
       WHERE user_id = $1
         AND requested_to_delete_at IS NULL
         AND content_hash = ANY($2::text[])`,
      [userId, hashes],
    );
    return rawRows<{ content_hash: string }>(result).map((row) => row.content_hash);
  }

  /**
   * `undefined` when the read did not join locations (the key is absent), `null` when it did
   * and the media has no place — so a compact read never claims "no location" it did not check.
   */
  protected static formatLocation(
    result: Partial<MediaLocationJoinSchema>,
  ): MediaLocation | null | undefined {
    if (!('l_id' in result)) return undefined;
    if (result.l_id == null) return null;
    return {
      id: result.l_id,
      formatted: result.l_formatted ?? '',
      name: result.l_name ?? '',
    };
  }

  protected formatMediaWithUser(
    result: MediaWithUserSchema & Partial<MediaLocationJoinSchema>,
  ): MediaWithUser {
    return {
      ...this.formatMedia(result),
      user: {
        id: result.u_id,
        username: result.username,
        name: result.name,
        surname: result.surname,
      },
    };
  }

  /**
   * The inverse of {@link MediaRepository.toRow}'s one special case.
   *
   * `pg`'s type parsers already hand back parsed jsonb, so this is normally the identity — but
   * a raw text read or an overridden parser yields the string instead, and `layout_config`
   * guards the same way. Anything that is not an array of keys reads as "no previews" rather
   * than propagating a shape no consumer can use.
   */
  protected static parsePreviews(value: MediaSchema['previews']): string[] | null {
    if (!value) return null;
    if (Array.isArray(value)) return value;
    try {
      const parsed: unknown = JSON.parse(value as unknown as string);
      return Array.isArray(parsed) ? (parsed as string[]) : null;
    } catch {
      return null;
    }
  }

  protected formatMedia(result: MediaSchema & Partial<MediaLocationJoinSchema>): Media {
    return {
      id: result.id,
      public_id: result.public_id,
      title: result.title,
      description: result.description,
      bytes: result.bytes,
      thumbnail_bytes: result.thumbnail_bytes,
      url: result.url,
      thumbnail: result.thumbnail,
      previews: MediaRepository.parsePreviews(result.previews),
      previews_bytes: result.previews_bytes,
      video_preview: result.video_preview,
      video_preview_bytes: result.video_preview_bytes,
      duration_seconds: result.duration_seconds ?? null,
      thumbnail_time_seconds: result.thumbnail_time_seconds ?? null,
      is_featured: result.is_featured,
      is_value_pillars: result.is_value_pillars,
      is_highlight: result.is_highlight,
      blocked_at: result.blocked_at,
      shape: result.shape,
      aspect_ratio: result.aspect_ratio,
      compression_level: result.compression_level,
      media_type: result.media_type,
      extension: result.extension,
      is_active: result.is_active,
      status: result.status,
      completed_at: result.completed_at,
      failed_reason: result.failed_reason,
      seo_alt: result.seo_alt,
      seo_title: result.seo_title,
      seo_description: result.seo_description,
      seo_filename: result.seo_filename,
      seo_generated_at: result.seo_generated_at,
      location_id: result.location_id ?? null,
      // The library files media by it, and the grid needs it on live updates to know which folder
      // a media belongs to. Absent on raw reads that don't select it.
      ...(result.folder_id !== undefined && { folder_id: result.folder_id }),
      location: MediaRepository.formatLocation(result),
      user_id: result.user_id,
      created_at: result.created_at,
      updated_at: result.updated_at,
    };
  }

  /**
   * Rows for `getSitemapMedia` / `countSitemapMedia`. One predicate, used by both, so the count
   * that decides how many shards exist can never disagree with the rows the shards contain.
   *
   * A media item is only public if it is itself visible AND it is published inside at least one
   * public portfolio or collection — the media table also holds atelier drafts, which are
   * reachable by URL but must never be advertised. It must also be fully processed and owned by a
   * share-ready artist.
   *
   * This is the structural "may a visitor reach it" rule. Whether it is worth INDEXING is
   * `INDEXABLE_MEDIA_PREDICATE` below, which the sitemap, IndexNow and the page's `noindex` use.
   */
  static readonly PUBLIC_MEDIA_PREDICATE = `m.requested_to_delete_at IS NULL
      AND m.blocked_at IS NULL
      AND m.is_active = true
      AND m.completed_at IS NOT NULL
      AND m.url IS NOT NULL
      AND ${artistShareReadySql('m.user_id')}
      AND (
        EXISTS (
          SELECT 1 FROM ${TABLES_ENUM.PORTFOLIO_MEDIA} pm
          INNER JOIN ${TABLES_ENUM.PORTFOLIOS} p ON p.id = pm.portfolio_id
          WHERE pm.media_id = m.id
            AND p.blocked_at IS NULL AND p.is_active = true AND p.is_indexable = true
        )
        OR EXISTS (
          SELECT 1 FROM ${TABLES_ENUM.COLLECTION_MEDIA} cm
          INNER JOIN ${TABLES_ENUM.COLLECTIONS} c ON c.id = cm.collection_id
          WHERE cm.media_id = m.id
            AND c.blocked_at IS NULL AND c.is_active = true AND c.is_indexable = true
        )
      )`;

  /**
   * `column` trimmed, or NULL when it is empty or only whitespace — the SQL twin of JS `.trim()`.
   * Plain `BTRIM(x)` strips spaces only, so a description of "\n" (Enter in an empty textarea)
   * would count as text here while the page, trimming in JS, showed nothing.
   */
  static nonBlankSql(column: string): string {
    return `NULLIF(BTRIM(${column}, E' \\t\\n\\r\\f\\u000b\\u00a0\\ufeff'), '')`;
  }

  /**
   * Whether a media page has words of its own to show: the artist's title or description, or the
   * AI SEO title AND description (the page renders them as its H1 and standfirst). Without any, the
   * page is a bare image under a generic "Artwork by {name}" heading — repeated across every such
   * page, which Google reads as thin, duplicate content and which drags down the whole site.
   *
   * Language-agnostic on purpose: the AI job writes the English main row and every locale's
   * `media_translations` in one run, and every locale falls back to the main row.
   *
   * Mirrors `resolveMediaPageText` (`@repo/common-lib/utils/media-page-text`), which decides what
   * the page displays. Change both together.
   */
  static readonly MEDIA_HAS_TEXT_SQL = `${MediaRepository.nonBlankSql('m.title')} IS NOT NULL
      OR ${MediaRepository.nonBlankSql('m.description')} IS NOT NULL
      OR (${MediaRepository.nonBlankSql('m.seo_title')} IS NOT NULL
          AND ${MediaRepository.nonBlankSql('m.seo_description')} IS NOT NULL)`;

  /**
   * The one "list it and let it be indexed" rule for media: public AND has text. Shared by the
   * sitemap rows and count, IndexNow, and the SEO metadata `noindex` — so a media URL is in the
   * sitemap if and only if its page is indexable.
   */
  static readonly INDEXABLE_MEDIA_PREDICATE = `${MediaRepository.PUBLIC_MEDIA_PREDICATE}
      AND (${MediaRepository.MEDIA_HAS_TEXT_SQL})`;

  /** Rows for `getSitemapMedia` / `countSitemapMedia`. */
  private static readonly SITEMAP_MEDIA_FROM = `
    FROM ${TABLES_ENUM.MEDIA} m
    INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = m.user_id
    WHERE ${MediaRepository.INDEXABLE_MEDIA_PREDICATE}`;

  /**
   * Public media for the sitemap, keyed by the PRIMARY media URL
   * (`/{username}/media/{public_id}`) — the URL the nested portfolio/collection views
   * canonicalize to, so only the canonical form is ever submitted.
   */
  async getSitemapMedia(limit: number, offset: number): Promise<SitemapMediaRow[]> {
    // A video also carries what a video-sitemap entry needs: its MP4, its poster (the image column
    // above is that same poster) and the English title/description — the sitemap <loc> is the
    // English URL. The user's own text wins; the AI SEO fills in for untitled work.
    const result = await Query.raw(
      `SELECT m.public_id, m.updated_at, ${sitemapImagePathSql('m')} AS thumbnail, u.username,
              m.media_type, m.url, m.created_at, m.duration_seconds,
              COALESCE(NULLIF(m.title, ''), m.seo_title) AS title,
              COALESCE(NULLIF(m.description, ''), m.seo_description) AS description
       ${MediaRepository.SITEMAP_MEDIA_FROM}
       ORDER BY m.id ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return (Array.isArray(rows) ? rows : []).map((row: SitemapMediaRow) => ({
      username: row.username,
      public_id: row.public_id,
      updated_at: row.updated_at,
      thumbnail: row.thumbnail ?? null,
      media_type: row.media_type,
      url: row.url ?? null,
      created_at: row.created_at,
      duration_seconds: row.duration_seconds ?? null,
      title: row.title ?? null,
      description: row.description ?? null,
    }));
  }

  /** Count for `getSitemapMedia` (same predicate). */
  async countSitemapMedia(): Promise<number> {
    const result = await Query.raw(
      `SELECT COUNT(*)::int AS count ${MediaRepository.SITEMAP_MEDIA_FROM}`,
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return Number((Array.isArray(rows) ? rows : [])[0]?.count ?? 0);
  }

  /** Upsert per-locale SEO rows into media_translations (one row per app language). */
  async upsertSeoTranslations(mediaId: number, rows: MediaSeoTranslation[]): Promise<void> {
    for (const r of rows) {
      await Query.raw(
        `INSERT INTO ${TABLES_ENUM.MEDIA_TRANSLATIONS} (language_code, media_id, seo_title, seo_description, seo_alt)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (language_code, media_id)
         DO UPDATE SET seo_title = EXCLUDED.seo_title, seo_description = EXCLUDED.seo_description, seo_alt = EXCLUDED.seo_alt`,
        [r.language_code, mediaId, r.seo_title ?? null, r.seo_description ?? null, r.seo_alt ?? null],
      );
    }
  }
}

type SitemapMediaRow = {
  username: string;
  public_id: string;
  updated_at: string;
  thumbnail: string | null;
  media_type: string;
  url: string | null;
  created_at: string;
  duration_seconds: number | null;
  title: string | null;
  description: string | null;
};
