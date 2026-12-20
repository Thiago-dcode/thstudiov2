import { Injectable } from '@nestjs/common';
import { ENUMS, EnumType, TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { DEFAULT_LANGUAGE } from '@repo/common-lib/constants/language';
import type { JournalSchema } from '@repo/common-lib/schemas/journal';
import type {
  FullJournal,
  JournalAuthor,
  JournalCategoryFilterItem,
  JournalCategoryItem,
  JournalListItem,
  JournalNeighbour,
  JournalNeighbours,
  TiptapContent,
} from '@repo/common-lib/types/journal';
import type { OffsetPaginationRequest } from '@repo/common-lib/types/request';
import type { Pagination } from '@repo/common-lib/types/response';
import { artistShareReadySql, visibleAccountSql } from '@repo/common-lib/utils/artist-share-ready';
import { foldLatinDiacriticsForMatch } from '@repo/common-lib/utils/fold-latin-diacritics';
import { resolveJournalExcerpt } from '@repo/common-lib/utils/journal-excerpt';
import { Query } from '@repo/database/facades';
import { GeneratedJournalsRepository } from './generated/journals.repository.base';

export type CreateJournalRowData = {
  user_id: number;
  title: string;
  slug: string;
  content: TiptapContent;
  cover_image: string | null;
  is_official: boolean;
  is_active: boolean;
  published_at: Date | null;
  seo_title: string | null;
  seo_description: string | null;
};

export type UpdateJournalRowData = Partial<{
  title: string;
  content: TiptapContent;
  cover_image: string | null;
  is_official: boolean;
  is_active: boolean;
  published_at: Date | null;
  seo_title: string | null;
  seo_description: string | null;
}>;

export type JournalPageFilter = {
  lang: string;
  isOfficial?: boolean;
  userId?: number;
  includeInactive?: boolean;
  visibleAccountsOnly?: boolean;
  categoryId?: number;
  categorySlug?: string;
  /** Free text matched (accent/case-insensitive, literal) against translated title and seo_description. */
  search?: string;
  pagination: OffsetPaginationRequest;
};

/** Escapes `\`, `%` and `_` so user text matches literally inside an `ILIKE` pattern. */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

type JournalListRow = {
  /** Bounded body (first 12 top-level nodes), only loaded when `seo_description` is blank. */
  excerpt_source?: TiptapContent | null;
  id: number;
  user_id: number;
  title: string;
  slug: string;
  cover_image: string | null;
  is_official: boolean;
  is_active: boolean;
  published_at: Date | null;
  seo_title: string | null;
  seo_description: string | null;
  created_at: Date;
  updated_at: Date;
  u_id: number;
  username: string;
  name: string | null;
  surname: string | null;
  avatar: string | null;
  profession: string | null;
  u_is_share_ready?: boolean;
  /** Only selected by official-capable reads; see `primaryPublicCategorySlugSql`. */
  primary_category_slug?: string | null;
};

type FullJournalRow = JournalListRow & {
  content: TiptapContent;
};

type JournalCategoryJoinRow = {
  journal_id: number;
  id: number;
  name: string;
  slug: string;
  type: EnumType<'CATEGORY_TYPE'>;
};

function normalizeLanguageCode(lang?: string | null): EnumType<'LANGUAGE_CODE'> {
  const upper = (lang ?? DEFAULT_LANGUAGE).toUpperCase();
  return (ENUMS.LANGUAGE_CODE as readonly string[]).includes(upper)
    ? (upper as EnumType<'LANGUAGE_CODE'>)
    : DEFAULT_LANGUAGE;
}

function formatAuthor(
  row: Pick<
    JournalListRow,
    'u_id' | 'username' | 'name' | 'surname' | 'avatar' | 'profession' | 'u_is_share_ready'
  >,
): JournalAuthor {
  return {
    id: row.u_id,
    username: row.username,
    name: row.name,
    surname: row.surname ?? null,
    avatar: row.avatar,
    profession: row.profession ?? null,
    is_share_ready: Boolean(row.u_is_share_ready),
  };
}

function formatListItemBase(
  row: JournalListRow,
  categories: JournalCategoryItem[],
): Omit<JournalListItem, 'excerpt'> {
  return {
    id: row.id,
    user_id: row.user_id,
    title: row.title,
    slug: row.slug,
    cover_image: row.cover_image,
    is_official: row.is_official,
    is_active: row.is_active,
    published_at: row.published_at,
    seo_title: row.seo_title,
    seo_description: row.seo_description,
    created_at: row.created_at,
    updated_at: row.updated_at,
    author: formatAuthor(row),
    categories,
    ...(row.primary_category_slug !== undefined
      ? { primary_category_slug: row.primary_category_slug }
      : {}),
  };
}

function formatListItem(row: JournalListRow, categories: JournalCategoryItem[]): JournalListItem {
  return {
    ...formatListItemBase(row, categories),
    excerpt: resolveJournalExcerpt(row.seo_description, row.excerpt_source),
  };
}

function formatFullJournal(row: FullJournalRow, categories: JournalCategoryItem[]): FullJournal {
  return {
    ...formatListItemBase(row, categories),
    content: row.content,
  };
}

@Injectable()
export class JournalsRepository extends GeneratedJournalsRepository {
  /**
   * What `/{u}/journals` lists (alias `j`): active, non-official artist journals.
   * Shared by profile counts, public neighbours, and the sitemap.
   */
  static readonly LISTED_JOURNAL_PREDICATE = 'j.is_active = true AND j.is_official = false';

  /**
   * What `/journals` lists (alias `j`): active, official platform journals.
   * Shared by public official neighbours and the sitemap.
   */
  static readonly LISTED_OFFICIAL_JOURNAL_PREDICATE = 'j.is_active = true AND j.is_official = true';

  /**
   * What an artist's public journal list shows (alias `j`): active, non-official journals of one
   * owner. `$2` is the owner id; account visibility is gated by `PublicArtistGuard`, not here.
   */
  static readonly PUBLIC_ARTIST_JOURNAL_PREDICATE =
    'j.is_active = true AND j.is_official = false AND j.user_id = $2';

  /**
   * List-card excerpt source: only when the translated `seo_description` is blank, the first 12
   * top-level nodes of the translated body (never the whole `content`); NULL otherwise. If those
   * blocks are all images/code the excerpt is `""` (accepted). Never leaves the API process.
   */
  static readonly EXCERPT_SOURCE_SQL = `CASE
    WHEN NULLIF(btrim(COALESCE(journal_translations.seo_description, journals.seo_description, '')), '') IS NULL
    THEN jsonb_build_object(
      'type', 'doc',
      'content', COALESCE(
        jsonb_path_query_array(COALESCE(journal_translations.content, journals.content), '$.content[0 to 11]'),
        '[]'::jsonb
      )
    )
  END AS excerpt_source`;

  /**
   * Slug of the journal's primary public category: the lowest-id category it carries that is a
   * public JOURNAL category (`type='JOURNAL'`, active, not internal-only; same filters as
   * `findPublicCategories`). NULL when it has none. `journalRef` is the journals table alias.
   * Single source of truth for the official `/journals/<category>/<slug>` URL.
   */
  static primaryPublicCategorySlugSql(journalRef: string): string {
    return `(SELECT pc.slug
       FROM ${TABLES_ENUM.JOURNAL_CATEGORIES} pjc
       INNER JOIN ${TABLES_ENUM.CATEGORIES} pc ON pc.id = pjc.category_id
       WHERE pjc.journal_id = ${journalRef}.id
         AND pc.type = 'JOURNAL'
         AND pc.is_active = true
         AND pc.is_internal_only = false
       ORDER BY pc.id ASC
       LIMIT 1)`;
  }

  constructor() {
    super();
  }

  /** Checks uniqueness against the matching partial unique index (`is_official` vs per-user). */
  async slugExists(slug: string, options: { isOfficial: boolean; userId: number }): Promise<boolean> {
    const query = this.query()
      .where('slug', '=', slug)
      .where('is_official', '=', options.isOfficial);

    if (!options.isOfficial) {
      query.where('user_id', '=', options.userId);
    }

    return await query.exists();
  }

  /**
   * The few columns the journal-assets module needs (storage path segment, the saved body for the
   * "still referenced?" check), only when `userId` owns the journal. Base `content`, never a
   * translation: that is what the editor saves.
   */
  async findOwnedBasics(
    journalId: number,
    userId: number,
  ): Promise<Pick<JournalSchema, 'id' | 'slug'> & { content: TiptapContent } | null> {
    const result = await Query.raw(
      `SELECT id, slug, content
       FROM ${TABLES_ENUM.JOURNALS}
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [journalId, userId],
    );
    return (
      (result.rows?.[0] as (Pick<JournalSchema, 'id' | 'slug'> & { content: TiptapContent }) | undefined) ??
      null
    );
  }

  /** Inserts a journal row, serializing `content` JSONB with `JSON.stringify`. */
  async createJournal(data: CreateJournalRowData): Promise<JournalSchema> {
    return await this.query().insertAndGet<JournalSchema>(
      [
        'user_id',
        'title',
        'slug',
        'content',
        'cover_image',
        'is_official',
        'is_active',
        'published_at',
        'seo_title',
        'seo_description',
      ],
      [
        data.user_id,
        data.title,
        data.slug,
        JSON.stringify(data.content),
        data.cover_image,
        data.is_official,
        data.is_active,
        data.published_at,
        data.seo_title,
        data.seo_description,
      ],
    );
  }

  /** Replaces the category assignments for a journal. */
  async syncCategories(journalId: number, categoryIds: number[]): Promise<void> {
    await Query.raw(
      `DELETE FROM ${TABLES_ENUM.JOURNAL_CATEGORIES} WHERE journal_id = $1`,
      [journalId],
    );

    if (!categoryIds.length) return;

    await Query.raw(
      `INSERT INTO ${TABLES_ENUM.JOURNAL_CATEGORIES} (journal_id, category_id)
       SELECT $1, unnest($2::int[])
       ON CONFLICT (journal_id, category_id) DO NOTHING`,
      [journalId, categoryIds],
    );
  }

  /** Updates allowed fields on a journal owned by `userId`. Returns `null` when not owned/missing. */
  async updateForOwner(
    id: number,
    userId: number,
    data: UpdateJournalRowData,
  ): Promise<JournalSchema | null> {
    const sets: string[] = [];
    const params: Array<string | number | boolean> = [];

    const push = (column: string, value: string | number | boolean | Date | null) => {
      if (value === null) {
        sets.push(`${column} = NULL`);
        return;
      }
      params.push(value instanceof Date ? value.toISOString() : value);
      sets.push(`${column} = $${params.length}`);
    };

    if (data.title !== undefined) push('title', data.title);
    if (data.content !== undefined) push('content', JSON.stringify(data.content));
    if (data.cover_image !== undefined) push('cover_image', data.cover_image);
    if (data.is_official !== undefined) push('is_official', data.is_official);
    if (data.is_active !== undefined) push('is_active', data.is_active);
    if (data.published_at !== undefined) push('published_at', data.published_at);
    if (data.seo_title !== undefined) push('seo_title', data.seo_title);
    if (data.seo_description !== undefined) push('seo_description', data.seo_description);

    if (!sets.length) {
      return (
        (await this.query()
          .where('id', '=', id)
          .where('user_id', '=', userId)
          .first<JournalSchema | null>()) ?? null
      );
    }

    sets.push('updated_at = NOW()');
    params.push(id, userId);

    const result = await Query.raw(
      `UPDATE ${TABLES_ENUM.JOURNALS}
       SET ${sets.join(', ')}
       WHERE id = $${params.length - 1} AND user_id = $${params.length}
       RETURNING *`,
      params,
    );

    return (result.rows?.[0] as JournalSchema | undefined) ?? null;
  }

  /** Deletes a journal owned by `userId` (FK cascades remove translations and category links). */
  async deleteByIdForOwner(id: number, userId: number): Promise<boolean> {
    const result = await Query.raw(
      `DELETE FROM ${TABLES_ENUM.JOURNALS}
       WHERE id = $1 AND user_id = $2
       RETURNING id`,
      [id, userId],
    );
    return (result.rows?.length ?? 0) > 0;
  }

  /** Batch-loads translated categories for a set of journal ids (avoids N+1). */
  async findCategoriesByJournalIds(
    journalIds: number[],
    lang: string,
  ): Promise<Map<number, JournalCategoryItem[]>> {
    const map = new Map<number, JournalCategoryItem[]>();
    if (!journalIds.length) return map;

    const languageCode = normalizeLanguageCode(lang);
    const result = await Query.raw(
      `SELECT
         jc.journal_id,
         c.id,
         COALESCE(ct.name, c.name) AS name,
         c.slug,
         c.type
       FROM ${TABLES_ENUM.JOURNAL_CATEGORIES} jc
       INNER JOIN ${TABLES_ENUM.CATEGORIES} c ON c.id = jc.category_id
       LEFT JOIN ${TABLES_ENUM.CATEGORY_TRANSLATIONS} ct
         ON ct.category_id = c.id AND ct.language_code = $2
       WHERE jc.journal_id = ANY($1::int[])
       ORDER BY c.id ASC`,
      [journalIds, languageCode],
    );

    const rows: JournalCategoryJoinRow[] = result.rows ?? [];
    for (const row of rows) {
      const list = map.get(row.journal_id) ?? [];
      list.push({ id: row.id, name: row.name, slug: row.slug, type: row.type });
      map.set(row.journal_id, list);
    }
    return map;
  }

  /**
   * Category tabs for the public `/journals` index: public JOURNAL categories that have at least
   * one listed official journal of a visible account, with the translated name (falls back to
   * `categories.name`) and the public journal count. With `scope.ownerId` it instead counts that
   * artist's public (active, non-official) journals (`PUBLIC_ARTIST_JOURNAL_PREDICATE`); account
   * visibility is then the caller's guard.
   */
  async findPublicCategories(
    lang: string,
    scope?: { ownerId?: number },
  ): Promise<JournalCategoryFilterItem[]> {
    const languageCode = normalizeLanguageCode(lang);
    const ownerId = scope?.ownerId;
    const scoped = ownerId !== undefined;
    const visibility = scoped
      ? JournalsRepository.PUBLIC_ARTIST_JOURNAL_PREDICATE
      : `${JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE}
         AND ${visibleAccountSql('u')}`;
    const result = await Query.raw(
      `SELECT
         c.id,
         COALESCE(ct.name, c.name) AS name,
         c.slug,
         COUNT(DISTINCT j.id)::int AS journal_count
       FROM ${TABLES_ENUM.CATEGORIES} c
       INNER JOIN ${TABLES_ENUM.JOURNAL_CATEGORIES} jc ON jc.category_id = c.id
       INNER JOIN ${TABLES_ENUM.JOURNALS} j ON j.id = jc.journal_id
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
       LEFT JOIN ${TABLES_ENUM.CATEGORY_TRANSLATIONS} ct
         ON ct.category_id = c.id AND ct.language_code = $1
       WHERE c.type = 'JOURNAL'
         AND c.is_active = true
         AND c.is_internal_only = false
         AND ${visibility}
       GROUP BY c.id, COALESCE(ct.name, c.name), c.slug
       ORDER BY journal_count DESC, name ASC`,
      scoped ? [languageCode, ownerId] : [languageCode],
    );

    return ((result.rows ?? []) as JournalCategoryFilterItem[]).map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      journal_count: Number(row.journal_count),
    }));
  }

  /** Loads a full journal by `id` with translation fallback, author summary, and categories. */
  async findFullById(id: number, lang: string): Promise<FullJournal | null> {
    const languageCode = normalizeLanguageCode(lang);
    const result = await Query.raw(
      `SELECT
         j.id,
         j.user_id,
         COALESCE(jt.title, j.title) AS title,
         j.slug,
         COALESCE(jt.content, j.content) AS content,
         j.cover_image,
         j.is_official,
         j.is_active,
         j.published_at,
         COALESCE(jt.seo_title, j.seo_title) AS seo_title,
         COALESCE(jt.seo_description, j.seo_description) AS seo_description,
         j.created_at,
         j.updated_at,
         u.id AS u_id,
         u.username,
         u.name,
         u.surname,
         u.avatar,
         u.profession,
         ${artistShareReadySql('u.id')} AS u_is_share_ready,
         ${JournalsRepository.primaryPublicCategorySlugSql('j')} AS primary_category_slug
       FROM ${TABLES_ENUM.JOURNALS} j
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
       LEFT JOIN ${TABLES_ENUM.JOURNAL_TRANSLATIONS} jt
         ON jt.journal_id = j.id AND jt.language_code = $2
       WHERE j.id = $1
       LIMIT 1`,
      [id, languageCode],
    );

    const row = result.rows?.[0] as FullJournalRow | undefined;
    if (!row) return null;

    const categoriesMap = await this.findCategoriesByJournalIds([row.id], languageCode);
    return formatFullJournal(row, categoriesMap.get(row.id) ?? []);
  }

  /** Paginated list of journals with translation fallback, author summary, and categories. */
  async findPage(filter: JournalPageFilter): Promise<{ rows: JournalListItem[]; pagination: Pagination }> {
    const languageCode = normalizeLanguageCode(filter.lang);

    const query = this.query()
      .rawSelect(
        [
          'journals.id',
          'journals.user_id',
          'COALESCE(journal_translations.title, journals.title) AS title',
          'journals.slug',
          'journals.cover_image',
          'journals.is_official',
          'journals.is_active',
          'journals.published_at',
          'COALESCE(journal_translations.seo_title, journals.seo_title) AS seo_title',
          'COALESCE(journal_translations.seo_description, journals.seo_description) AS seo_description',
          'journals.created_at',
          'journals.updated_at',
          JournalsRepository.EXCERPT_SOURCE_SQL,
          'users.id AS u_id',
          'users.username',
          'users.name',
          'users.surname',
          'users.avatar',
          'users.profession',
          `${artistShareReadySql('users.id')} AS u_is_share_ready`,
          `${JournalsRepository.primaryPublicCategorySlugSql('journals')} AS primary_category_slug`,
        ].join(', '),
      )
      .join('user_id', TABLES_ENUM.USERS, 'id', 'INNER')
      .join(
        'id',
        TABLES_ENUM.JOURNAL_TRANSLATIONS,
        'journal_id',
        'LEFT',
        `AND ${TABLES_ENUM.JOURNAL_TRANSLATIONS}.language_code = '${languageCode}'`,
      );

    let categoryId = filter.categoryId;
    if (filter.categorySlug !== undefined) {
      // Resolve the slug first so it shares the single `journal_categories` join below
      // (no duplicate join, no duplicate rows). Unknown slug or a conflicting id matches nothing.
      const slugResult = await Query.raw(
        `SELECT id FROM ${TABLES_ENUM.CATEGORIES} WHERE slug = $1 LIMIT 1`,
        [filter.categorySlug],
      );
      const slugId = (slugResult.rows?.[0] as { id: number } | undefined)?.id ?? -1;
      categoryId = categoryId === undefined || categoryId === slugId ? slugId : -1;
    }

    if (categoryId !== undefined) {
      query
        .join('id', TABLES_ENUM.JOURNAL_CATEGORIES, 'journal_id', 'INNER')
        .where('journal_categories.category_id', '=', categoryId);
    }

    const search = filter.search?.trim();
    if (search) {
      const pattern = `%${escapeLike(foldLatinDiacriticsForMatch(search))}%`;
      query.whereGroup([
        [
          'unaccent(COALESCE(journal_translations.title, journals.title))',
          'ILIKE',
          pattern,
          'where',
        ],
        [
          "unaccent(COALESCE(journal_translations.seo_description, journals.seo_description, ''))",
          'ILIKE',
          pattern,
          'orWhere',
        ],
      ]);
    }

    if (filter.isOfficial !== undefined) {
      query.where('journals.is_official', '=', filter.isOfficial);
    }

    if (filter.userId !== undefined) {
      query.where('journals.user_id', '=', filter.userId);
    }

    if (!filter.includeInactive) {
      query.where('journals.is_active', '=', true);
    }

    if (filter.visibleAccountsOnly) {
      query.where('users.is_active', '=', true);
      query.where('users.banned', '=', false);
      query.where('users.deletion_requested_at', '=', null);
    }

    query.orderBy('COALESCE(journals.published_at, journals.created_at)', 'DESC');
    query.orderBy('journals.created_at', 'DESC');
    query.orderBy('journals.id', 'DESC');

    const pagination = await this.handleOffsetPagination(query, filter.pagination);
    const rawRows = (await query.get<JournalListRow[]>()) ?? [];
    const categoriesMap = await this.findCategoriesByJournalIds(
      rawRows.map((r) => r.id),
      languageCode,
    );

    const rows = rawRows.map((row) => formatListItem(row, categoriesMap.get(row.id) ?? []));
    return { rows, pagination };
  }

  /**
   * Public read for an official platform journal (`GET /api/v1/journals/:slug`).
   * Enforces account visibility (`is_active`, not `banned`, not pending deletion).
   */
  async findPublicBySlug(
    slug: string,
    lang: string,
    options?: { includeInactive?: boolean },
  ): Promise<FullJournal | null> {
    const languageCode = normalizeLanguageCode(lang);
    const activeClause = options?.includeInactive ? '' : 'AND j.is_active = true';

    const result = await Query.raw(
      `SELECT
         j.id,
         j.user_id,
         COALESCE(jt.title, j.title) AS title,
         j.slug,
         COALESCE(jt.content, j.content) AS content,
         j.cover_image,
         j.is_official,
         j.is_active,
         j.published_at,
         COALESCE(jt.seo_title, j.seo_title) AS seo_title,
         COALESCE(jt.seo_description, j.seo_description) AS seo_description,
         j.created_at,
         j.updated_at,
         u.id AS u_id,
         u.username,
         u.name,
         u.surname,
         u.avatar,
         u.profession,
         ${artistShareReadySql('u.id')} AS u_is_share_ready,
         ${JournalsRepository.primaryPublicCategorySlugSql('j')} AS primary_category_slug
       FROM ${TABLES_ENUM.JOURNALS} j
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
       LEFT JOIN ${TABLES_ENUM.JOURNAL_TRANSLATIONS} jt
         ON jt.journal_id = j.id AND jt.language_code = $2
       WHERE j.slug = $1
         AND j.is_official = true
         ${activeClause}
         AND u.is_active = true
         AND u.banned = false
         AND u.deletion_requested_at IS NULL
       LIMIT 1`,
      [slug, languageCode],
    );

    const row = result.rows?.[0] as FullJournalRow | undefined;
    if (!row) return null;

    const categoriesMap = await this.findCategoriesByJournalIds([row.id], languageCode);
    return formatFullJournal(row, categoriesMap.get(row.id) ?? []);
  }

  /**
   * User-scoped read (`GET /api/v1/users/:username/journals/:slug`).
   * Account visibility is guarded by `PublicArtistGuard`; `includeInactive` is set when the caller
   * is the owner or an admin.
   */
  async findByUsernameAndSlug(
    username: string,
    slug: string,
    lang: string,
    options?: { includeInactive?: boolean },
  ): Promise<FullJournal | null> {
    const languageCode = normalizeLanguageCode(lang);
    const activeClause = options?.includeInactive ? '' : 'AND j.is_active = true';

    const result = await Query.raw(
      `SELECT
         j.id,
         j.user_id,
         COALESCE(jt.title, j.title) AS title,
         j.slug,
         COALESCE(jt.content, j.content) AS content,
         j.cover_image,
         j.is_official,
         j.is_active,
         j.published_at,
         COALESCE(jt.seo_title, j.seo_title) AS seo_title,
         COALESCE(jt.seo_description, j.seo_description) AS seo_description,
         j.created_at,
         j.updated_at,
         u.id AS u_id,
         u.username,
         u.name,
         u.surname,
         u.avatar,
         u.profession,
         ${artistShareReadySql('u.id')} AS u_is_share_ready
       FROM ${TABLES_ENUM.JOURNALS} j
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
       LEFT JOIN ${TABLES_ENUM.JOURNAL_TRANSLATIONS} jt
         ON jt.journal_id = j.id AND jt.language_code = $3
       WHERE lower(u.username) = lower($1)
         AND j.slug = $2
         AND j.is_official = false
         ${activeClause}
       LIMIT 1`,
      [username.trim(), slug, languageCode],
    );

    const row = result.rows?.[0] as FullJournalRow | undefined;
    if (!row) return null;

    const categoriesMap = await this.findCategoriesByJournalIds([row.id], languageCode);
    return formatFullJournal(row, categoriesMap.get(row.id) ?? []);
  }

  /**
   * Owner-scoped read (`GET /api/v1/journals/mine/:slug`).
   * Returns any journal owned by `userId` (active or draft, official or non-official).
   */
  async findByOwnerAndSlug(
    userId: number,
    slug: string,
    lang: string,
    options?: { isOfficial?: boolean },
  ): Promise<FullJournal | null> {
    const languageCode = normalizeLanguageCode(lang);
    const params: Array<string | number | boolean> = [userId, slug, languageCode];
    let officialClause = '';
    if (options?.isOfficial !== undefined) {
      params.push(options.isOfficial);
      officialClause = `AND j.is_official = $${params.length}`;
    }

    const result = await Query.raw(
      `SELECT
         j.id,
         j.user_id,
         COALESCE(jt.title, j.title) AS title,
         j.slug,
         COALESCE(jt.content, j.content) AS content,
         j.cover_image,
         j.is_official,
         j.is_active,
         j.published_at,
         COALESCE(jt.seo_title, j.seo_title) AS seo_title,
         COALESCE(jt.seo_description, j.seo_description) AS seo_description,
         j.created_at,
         j.updated_at,
         u.id AS u_id,
         u.username,
         u.name,
         u.surname,
         u.avatar,
         u.profession,
         ${artistShareReadySql('u.id')} AS u_is_share_ready,
         ${JournalsRepository.primaryPublicCategorySlugSql('j')} AS primary_category_slug
       FROM ${TABLES_ENUM.JOURNALS} j
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
       LEFT JOIN ${TABLES_ENUM.JOURNAL_TRANSLATIONS} jt
         ON jt.journal_id = j.id AND jt.language_code = $3
       WHERE j.user_id = $1
         AND j.slug = $2
         ${officialClause}
       ORDER BY j.is_official ASC, j.id DESC
       LIMIT 1`,
      params,
    );

    const row = result.rows?.[0] as FullJournalRow | undefined;
    if (!row) return null;

    const categoriesMap = await this.findCategoriesByJournalIds([row.id], languageCode);
    return formatFullJournal(row, categoriesMap.get(row.id) ?? []);
  }

  /**
   * The public artist journals immediately before (`prev`, newer) and after (`next`, older)
   * `current` in the artist's list (`COALESCE(published_at, created_at) DESC, created_at DESC, id DESC`).
   * Compares against `cur` directly in Postgres so microsecond timestamp precision is never lost
   * through JS `Date` serialization, and explicitly excludes `j.id = cur.id`.
   * Only links to `LISTED_JOURNAL_PREDICATE` rows so cached HTML never leaks drafts or official posts.
   */
  async getNeighbours(
    current: Pick<JournalSchema, 'id' | 'user_id' | 'published_at' | 'created_at'>,
    lang: string,
  ): Promise<JournalNeighbours> {
    const languageCode = normalizeLanguageCode(lang);
    const params = [current.user_id, current.id, languageCode];

    const fetchSide = async (side: 'next' | 'prev'): Promise<JournalNeighbour | null> => {
      const op = side === 'next' ? '<' : '>';
      const dir = side === 'next' ? 'DESC' : 'ASC';
      const result = await Query.raw(
        `SELECT
           j.id,
           j.slug,
           COALESCE(jt.title, j.title) AS title,
           j.cover_image
         FROM ${TABLES_ENUM.JOURNALS} j
         INNER JOIN ${TABLES_ENUM.JOURNALS} cur
           ON cur.id = $2
         LEFT JOIN ${TABLES_ENUM.JOURNAL_TRANSLATIONS} jt
           ON jt.journal_id = j.id AND jt.language_code = $3
         WHERE j.user_id = $1
           AND j.id <> cur.id
           AND ${JournalsRepository.LISTED_JOURNAL_PREDICATE}
           AND (COALESCE(j.published_at, j.created_at), j.created_at, j.id) ${op} (COALESCE(cur.published_at, cur.created_at), cur.created_at, cur.id)
         ORDER BY COALESCE(j.published_at, j.created_at) ${dir}, j.created_at ${dir}, j.id ${dir}
         LIMIT 1`,
        params,
      );
      const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
      const row = (Array.isArray(rows) ? rows : [])[0] as JournalNeighbour | undefined;
      return row ?? null;
    };

    const [next, prev] = await Promise.all([fetchSide('next'), fetchSide('prev')]);
    return { next, prev };
  }

  /**
   * The public official platform journals immediately before (`prev`, newer) and after (`next`, older)
   * `current` in the `/journals` list (`COALESCE(published_at, created_at) DESC, created_at DESC, id DESC`).
   * Compares against `cur` directly in Postgres so microsecond timestamp precision is never lost
   * through JS `Date` serialization, and explicitly excludes `j.id = cur.id`.
   * Only links to `LISTED_OFFICIAL_JOURNAL_PREDICATE` rows of visible accounts so cached HTML never
   * leaks drafts, artist journals, or hidden accounts.
   */
  async getOfficialNeighbours(
    current: Pick<JournalSchema, 'id' | 'published_at' | 'created_at'>,
    lang: string,
  ): Promise<JournalNeighbours> {
    const languageCode = normalizeLanguageCode(lang);
    const params = [current.id, languageCode];

    const fetchSide = async (side: 'next' | 'prev'): Promise<JournalNeighbour | null> => {
      const op = side === 'next' ? '<' : '>';
      const dir = side === 'next' ? 'DESC' : 'ASC';
      const result = await Query.raw(
        `SELECT
           j.id,
           j.slug,
           COALESCE(jt.title, j.title) AS title,
           j.cover_image,
           ${JournalsRepository.primaryPublicCategorySlugSql('j')} AS primary_category_slug
         FROM ${TABLES_ENUM.JOURNALS} j
         INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
         INNER JOIN ${TABLES_ENUM.JOURNALS} cur
           ON cur.id = $1
         LEFT JOIN ${TABLES_ENUM.JOURNAL_TRANSLATIONS} jt
           ON jt.journal_id = j.id AND jt.language_code = $2
         WHERE j.id <> cur.id
           AND ${JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE}
           AND ${visibleAccountSql('u')}
           AND (COALESCE(j.published_at, j.created_at), j.created_at, j.id) ${op} (COALESCE(cur.published_at, cur.created_at), cur.created_at, cur.id)
         ORDER BY COALESCE(j.published_at, j.created_at) ${dir}, j.created_at ${dir}, j.id ${dir}
         LIMIT 1`,
        params,
      );
      const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
      const row = (Array.isArray(rows) ? rows : [])[0] as JournalNeighbour | undefined;
      return row ?? null;
    };

    const [next, prev] = await Promise.all([fetchSide('next'), fetchSide('prev')]);
    return { next, prev };
  }

  /** Sitemap enumeration: active non-official journals of visible, share-ready artists. */
  async getSitemapJournals(
    limit: number,
    offset: number,
  ): Promise<{ username: string; slug: string; updated_at: string; cover_image: string | null }[]> {
    const result = await Query.raw(
      `SELECT j.slug, j.updated_at, j.cover_image, u.username
       FROM ${TABLES_ENUM.JOURNALS} j
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
       WHERE ${JournalsRepository.LISTED_JOURNAL_PREDICATE}
         AND ${visibleAccountSql('u')}
         AND ${artistShareReadySql('u.id')}
       ORDER BY j.id ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return (Array.isArray(rows) ? rows : []).map(
      (row: { username: string; slug: string; updated_at: string; cover_image: string | null }) => ({
        username: row.username,
        slug: row.slug,
        updated_at: row.updated_at,
        cover_image: row.cover_image ?? null,
      }),
    );
  }

  /** Count for `getSitemapJournals` (same predicate). */
  async countSitemapJournals(): Promise<number> {
    const result = await Query.raw(
      `SELECT COUNT(*)::int AS count
       FROM ${TABLES_ENUM.JOURNALS} j
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
       WHERE ${JournalsRepository.LISTED_JOURNAL_PREDICATE}
         AND ${visibleAccountSql('u')}
         AND ${artistShareReadySql('u.id')}`,
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return Number((Array.isArray(rows) ? rows : [])[0]?.count ?? 0);
  }

  /** Sitemap enumeration: active official platform journals of visible accounts. */
  async getSitemapOfficialJournals(
    limit: number,
    offset: number,
  ): Promise<
    { slug: string; category_slug: string; updated_at: string; cover_image: string | null }[]
  > {
    const result = await Query.raw(
      `SELECT j.slug, j.updated_at, j.cover_image, pc.category_slug
       FROM ${TABLES_ENUM.JOURNALS} j
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
       CROSS JOIN LATERAL (SELECT ${JournalsRepository.primaryPublicCategorySlugSql('j')} AS category_slug) pc
       WHERE ${JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE}
         AND ${visibleAccountSql('u')}
         AND pc.category_slug IS NOT NULL
       ORDER BY j.id ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset],
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return (Array.isArray(rows) ? rows : []).map(
      (row: {
        slug: string;
        category_slug: string;
        updated_at: string;
        cover_image: string | null;
      }) => ({
        slug: row.slug,
        category_slug: row.category_slug,
        updated_at: row.updated_at,
        cover_image: row.cover_image ?? null,
      }),
    );
  }

  /** Count for `getSitemapOfficialJournals` (same predicate). */
  async countSitemapOfficialJournals(): Promise<number> {
    const result = await Query.raw(
      `SELECT COUNT(*)::int AS count
       FROM ${TABLES_ENUM.JOURNALS} j
       INNER JOIN ${TABLES_ENUM.USERS} u ON u.id = j.user_id
       WHERE ${JournalsRepository.LISTED_OFFICIAL_JOURNAL_PREDICATE}
         AND ${visibleAccountSql('u')}
         AND ${JournalsRepository.primaryPublicCategorySlugSql('j')} IS NOT NULL`,
    );
    const rows = Array.isArray(result) ? result[0] : result?.rows ?? [];
    return Number((Array.isArray(rows) ? rows : [])[0]?.count ?? 0);
  }
}
