import { Injectable } from '@nestjs/common';
import { BaseRepository } from '@repo/database/repositories';
import { RequestService } from 'src/common/services/request.service';
import {
  CategorySchema,
  CategoryWithTranslationSchemaColumns,
  CategoryWithTranslationsSchema,
} from '@repo/common-lib/schemas/category';
import {
  CategoryBase,
  CategoryIndexRequest,
  CreateCategoryInput,
  UpdateCategoryInput,
} from '@repo/common-lib/types/category';
import { EnumType, TABLES_ENUM } from '@repo/common-lib/constants/enums';
import { QueryBuilder } from '@repo/database/queryBuilder';

export type CategoryFlagRow = {
  id: number;
  is_internal_only: boolean;
  type: EnumType<'CATEGORY_TYPE'>;
};

export type CategoryVisibilityOptions = {
  includeInternalOnly?: boolean;
};

@Injectable()
export class CategoriesRepository extends BaseRepository {
  constructor(private readonly requestService: RequestService) {
    super('categories');
  }
  private readonly BASE_COLUMNS: CategoryWithTranslationSchemaColumns[] = [
    'categories.id',
    'categories.name',
    'categories.slug',
    'categories.parent_id',
    'categories.is_featured',
    'categories.is_active',
    'categories.is_internal_only',
    'categories.type',
    'categories.tags',
    'categories.thumbnail',
    'category_translations.name as tr_name',
  ];

  private readonly ROW_SELECT: (keyof CategorySchema)[] = [
    'id',
    'name',
    'slug',
    'tags',
    'thumbnail',
    'is_featured',
    'is_active',
    'is_internal_only',
    'type',
    'parent_id',
    'created_at',
    'updated_at',
  ];

  private readonly ACTIVE_COLUMNS: (keyof CategorySchema)[] = [
    'id',
    'name',
    'slug',
    'tags',
    'is_featured',
    'is_active',
    'is_internal_only',
    'type',
    'parent_id',
    'ai_selectable',
  ];

  private readonly ACTIVE_LOCALIZED_COLUMNS: string[] = [
    'categories.id',
    'categories.name',
    'categories.slug',
    'categories.tags',
    'categories.is_featured',
    'categories.is_active',
    'categories.is_internal_only',
    'categories.type',
    'categories.parent_id',
    'categories.ai_selectable',
    'category_translations.name as tr_name',
  ];

  async findAll(
    filters: CategoryIndexRequest,
    options?: CategoryVisibilityOptions,
  ) {
    const query = await this.applyFilters(
      filters,
      this.query().select(this.BASE_COLUMNS),
      options,
    );
    return this.formatCategories(
      await query.get<CategoryWithTranslationsSchema[]>(),
    );
  }

  /**
   * All active categories (including TAGS) as {@link CategoryBase} without `thumbnail`.
   * When `options?.localized` is true, joins `category_translations` for the current request
   * language and falls back to the canonical English `name`. Without `localized` (e.g. AI jobs),
   * returns canonical English `name` with no translation join.
   * Excludes `is_internal_only = true` unless `options?.includeInternalOnly` is true.
   */
  async findAllActive(
    options?: CategoryVisibilityOptions & { localized?: boolean },
  ): Promise<Omit<CategoryBase, 'thumbnail'>[]> {
    const localized = options?.localized === true;
    const query = this.query();

    if (localized) {
      query.select(this.ACTIVE_LOCALIZED_COLUMNS);
      this.joinCategoryTranslationForRequestLanguage(query);
      query.where('categories.is_active', '=', true);
      if (!options?.includeInternalOnly) {
        query.where('categories.is_internal_only', '=', false);
      }
    } else {
      query.select(this.ACTIVE_COLUMNS).where('is_active', '=', true);
      if (!options?.includeInternalOnly) {
        query.where('is_internal_only', '=', false);
      }
    }

    const rows = await query.get<
      (Omit<CategorySchema, 'created_at' | 'updated_at' | 'thumbnail'> & {
        tr_name?: string | null;
      })[]
    >();

    return rows.map((row) => this.formatActiveCategory(row));
  }

  /** Minimal lookup for server-side attach guards (existence, `is_internal_only`, and `type`). */
  async findByIdsWithFlags(ids: number[]): Promise<CategoryFlagRow[]> {
    if (!ids.length) return [];
    const rows = await this.query()
      .select(['id', 'is_internal_only', 'type'])
      .whereIn('id', ids)
      .get<CategoryFlagRow[]>();

    return rows.map((row) => ({
      id: row.id,
      is_internal_only: Boolean(row.is_internal_only),
      type: row.type,
    }));
  }

  async slugExists(slug: string, excludeId?: number): Promise<boolean> {
    let q = this.query().where('slug', '=', slug);
    if (excludeId != null) {
      q = q.where('id', '!=', excludeId);
    }
    return q.exists();
  }

  async findById(id: number): Promise<CategorySchema | null> {
    return await this.query()
      .select(this.ROW_SELECT)
      .where('id', '=', id)
      .first<CategorySchema>();
  }

  /** Same translation join + resolved `name` as {@link findAll}. */
  async findByIdAsBase(id: number): Promise<CategoryBase | null> {
    const row = await this.joinCategoryTranslationForRequestLanguage(
      this.query().select(this.BASE_COLUMNS),
    )
      .where('id', '=', id)
      .first<CategoryWithTranslationsSchema>();
    if (!row) return null;
    return this.formatOneCategoryRow(row);
  }

  async create(
    input: Omit<CreateCategoryInput, 'translations'>,
  ): Promise<CategorySchema> {
    const {
      name,
      slug,
      tags,
      thumbnail,
      is_featured,
      is_active,
      is_internal_only,
      type,
      parent_id,
    } = input;

    const cols = [
      'name',
      'slug',
      'tags',
      'thumbnail',
      'is_featured',
      'is_active',
      'is_internal_only',
      'type',
      'parent_id',
    ];
    const values = [
      name,
      slug,
      tags,
      thumbnail,
      is_featured,
      is_active,
      is_internal_only ?? false,
      type,
      parent_id,
    ] as const;

    return this.query().insertAndGet<CategorySchema>(
      [...cols],
      [...values],
      this.ROW_SELECT,
    );
  }

  async updateById(
    id: number,
    input: UpdateCategoryInput,
  ): Promise<CategorySchema> {
    const cols = Object.keys(input) as (keyof typeof input)[];
    const values = cols.map((c) => input[c]!);
    if (cols.length) {
      await this.query().where('id', '=', id).update(cols as string[], values);
    }

    const category = await this.findById(id);
    if (!category) {
      throw new Error(`Category ${id} not found after update`);
    }

    return category;
  }

  private formatActiveCategory(
    row: Omit<CategorySchema, 'created_at' | 'updated_at' | 'thumbnail'> & {
      tr_name?: string | null;
    },
  ): Omit<CategoryBase, 'thumbnail'> {
    const displayName =
      row.tr_name != null && String(row.tr_name).trim() !== ''
        ? row.tr_name
        : row.name;
    return {
      id: row.id,
      name: displayName,
      slug: row.slug,
      tags: row.tags ? row.tags.split(',') : [],
      parent_id: row.parent_id,
      is_featured: row.is_featured,
      is_active: row.is_active,
      is_internal_only: Boolean(row.is_internal_only),
      type: row.type,
      ai_selectable: row.ai_selectable,
    };
  }

  private formatOneCategoryRow(
    row: CategoryWithTranslationsSchema,
  ): CategoryBase {
    const {
      id,
      name,
      slug,
      tags,
      parent_id,
      thumbnail,
      is_featured,
      is_active,
      is_internal_only,
      type,
      tr_name,
    } = row;
    const displayName =
      tr_name != null && String(tr_name).trim() !== '' ? tr_name : name;
    return {
      id,
      tags: tags ? tags.split(',') : [],
      name: displayName,
      slug,
      parent_id,
      thumbnail,
      is_featured,
      is_active,
      is_internal_only: Boolean(is_internal_only),
      type,
    };
  }

  private formatCategories(
    result: CategoryWithTranslationsSchema[],
  ): CategoryBase[] {
    const categories: {
      [id: number]: CategoryBase;
    } = {};
    for (let i = 0; i < result.length; i++) {
      const row = result[i];
      categories[row.id] = this.formatOneCategoryRow(row);
    }

    return Object.values(categories);
  }

  private joinCategoryTranslationForRequestLanguage(
    query: QueryBuilder,
  ): QueryBuilder {
    const lang = this.requestService.language;
    return query.join(
      'id',
      TABLES_ENUM.CATEGORY_TRANSLATIONS,
      'category_id',
      'LEFT',
      `AND category_translations.language_code = '${lang}'`,
    );
  }

  async applyFilters(
    filters: CategoryIndexRequest,
    query: QueryBuilder,
    options?: CategoryVisibilityOptions,
  ): Promise<QueryBuilder> {
    this.joinCategoryTranslationForRequestLanguage(query);

    if (!options?.includeInternalOnly) {
      query.where('categories.is_internal_only', '=', false);
    }

    if (filters.user_id) {
      query
        .join('id', 'user_categories', 'category_id', 'LEFT')
        .where('user_categories.user_id', '=', filters.user_id);
    }

    if (filters.search) {
      const search = filters.search.toLowerCase();
      // Use whereGroup to properly group OR conditions with parentheses
      // This generates: WHERE lang = X AND (name LIKE Y OR tags LIKE Y OR tr_name LIKE Y)
      query.whereGroup([
        ['categories.name', 'ILIKE', `%${search}%`, 'where'],
        ['categories.tags', 'ILIKE', `%${search}%`, 'orWhere'],
        ['category_translations.name', 'ILIKE', `%${search}%`, 'orWhere'],
      ]);
    }
    if (filters.parent_id) {
      query.where('parent_id', '=', filters.parent_id);
    }

    if (filters.type) {
      query.where('categories.type', '=', filters.type);
    } else {
      // TAGS are LLM-only (media content tagging), TECHNIQUEs only describe a single media
      // (angle, framing…), and JOURNAL categories are editorial journal taxonomy — none belong
      // in untyped directory / profile / portfolio category queries. Explicitly querying the type
      // still works.
      query.where('categories.type', '!=', 'TAGS');
      query.where('categories.type', '!=', 'TECHNIQUE');
      query.where('categories.type', '!=', 'JOURNAL');
    }

    if (filters.exclude_parents) {
      query.where('categories.parent_id', 'IS NOT', null);
    }

    if (filters.categories?.length) {
      query.whereIn('categories.id', filters.categories);
    }

    if (filters.slugs?.length) {
      query.whereIn('categories.slug', filters.slugs);
    }

    if (typeof filters.is_featured === 'boolean') {
      query.where('categories.is_featured', '=', filters.is_featured);
    }

    if (typeof filters.is_active === 'boolean') {
      query.where('categories.is_active', '=', filters.is_active);
    } else if (
      !filters.user_id &&
      !filters.slugs?.length &&
      !filters.categories?.length
    ) {
      query.where('categories.is_active', '=', true);
    }

    this.requestService.pagination =
      await this.handleOffsetPagination(query, filters);

    if (filters.random) {
      query.random();
    }
    return query;
  }
}
