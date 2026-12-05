import { SQL_ORDER_DIRECTIONS } from "@repo/common-lib/constants/database";
import type { EnumType } from "@repo/common-lib/constants/enums";
import { ENUMS } from "@repo/common-lib/constants/enums";
import {
  DEFAULT_MEDIA_ORDER_BY,
  MEDIA_ORDER_BY_COLUMNS,
} from "@repo/common-lib/constants/media";
import type { SqlOrderDirection } from "@repo/common-lib/types/database";
import type {
  GetAllUserMediaQueryParams,
  MediaOrderBy,
} from "@repo/common-lib/types/media";
import { firstString, optionalTrim } from "@repo/common-lib/utils/parse-params";
import { validateUUID } from "@repo/common-lib/utils/uuid";

/**
 * Shared between the server page (which reads the URL) and the filter bar (which writes it), so
 * both agree on what a value means and which ones are left out of the URL as defaults.
 */
export const MEDIA_PATH = "/atelier/library";
const DEFAULT_MEDIA_PER_PAGE = 25;
const DEFAULT_MEDIA_ORDER: SqlOrderDirection = "DESC";

export type MediaShapeFilter = EnumType<"MEDIA_SHAPE">;
export type MediaTypeFilter = EnumType<"MEDIA_TYPE">;

export type MediaListQuery = {
  search?: string;
  shape?: MediaShapeFilter;
  media_type?: MediaTypeFilter;
  order_by: MediaOrderBy;
  order: SqlOrderDirection;
  per_page?: number;
};

export type FolderResource = "portfolio" | "collection";
type ResourceMediaFilters = Pick<
  MediaListQuery,
  "search" | "shape" | "media_type"
>;

function oneOf<T extends string>(
  options: readonly T[],
  value: string | null | undefined,
): T | undefined {
  return value && options.includes(value as T) ? (value as T) : undefined;
}

/** Reads the list query from URL params; anything unknown falls back to the default. */
export function parseMediaListQuery(
  get: (key: string) => string | null | undefined,
): MediaListQuery {
  const perPage = Number.parseInt(get("per_page") ?? "", 10);
  return {
    ...parseResourceMediaFilters(get),
    order_by:
      oneOf(MEDIA_ORDER_BY_COLUMNS, get("order_by")) ?? DEFAULT_MEDIA_ORDER_BY,
    order:
      oneOf(SQL_ORDER_DIRECTIONS, get("order")?.toUpperCase()) ??
      DEFAULT_MEDIA_ORDER,
    per_page: Number.isFinite(perPage) && perPage > 0 ? perPage : undefined,
  };
}

function parseResourceMediaFilters(
  get: (key: string) => string | null | undefined,
): ResourceMediaFilters {
  return {
    search: optionalTrim(get("search") ?? undefined),
    shape: oneOf(ENUMS.MEDIA_SHAPE, get("shape")),
    media_type: oneOf(ENUMS.MEDIA_TYPE, get("media_type")),
  };
}

/** Query values for the unencoded API query builder; free text is encoded exactly once here. */
function resourceMediaFilterParams(
  filters: ResourceMediaFilters,
): Pick<GetAllUserMediaQueryParams, "search" | "shape" | "media_type"> {
  return {
    ...(filters.search && { search: encodeURIComponent(filters.search) }),
    ...(filters.shape && { shape: filters.shape }),
    ...(filters.media_type && { media_type: filters.media_type }),
  };
}

export function folderResourceHref(
  resource: FolderResource,
  publicId: string,
  includeChildren: boolean,
  filters: ResourceMediaFilters,
) {
  const params = new URLSearchParams({ fromFolder: publicId });
  if (includeChildren) params.set("includeChildren", "1");
  if (filters.search) params.set("search", filters.search);
  if (filters.shape) params.set("shape", filters.shape);
  if (filters.media_type) params.set("media_type", filters.media_type);
  return `/atelier/${resource}s/create?${params}`;
}

export async function parseFolderMediaSource(
  params: Record<string, string | string[] | undefined>,
) {
  const publicId = params.fromFolder;
  if (
    typeof publicId !== "string" ||
    publicId[14] !== "4" ||
    !(await validateUUID(publicId))
  )
    return;
  const filters = parseResourceMediaFilters((key) => firstString(params[key]));
  return {
    publicId,
    query: {
      ...(params.includeChildren === "1" && { includeChildren: true }),
      ...resourceMediaFilterParams(filters),
    },
  };
}

/**
 * The URL params for a list query. Defaults are left out so the plain `/atelier/library` URL stays
 * canonical, and `page` is never carried over: a new filter or sort starts from page 1.
 */
export function mediaListQueryParams(
  query: MediaListQuery,
): Record<string, string> {
  const params: Record<string, string> = {};
  // `queryParamBuilder` doesn't encode: free text with `&`, `#` or `+` would break the URL.
  if (query.search) params.search = encodeURIComponent(query.search);
  if (query.shape) params.shape = query.shape;
  if (query.media_type) params.media_type = query.media_type;
  if (query.order_by !== DEFAULT_MEDIA_ORDER_BY)
    params.order_by = query.order_by;
  if (query.order !== DEFAULT_MEDIA_ORDER) params.order = query.order;
  if (query.per_page && query.per_page !== DEFAULT_MEDIA_PER_PAGE) {
    params.per_page = String(query.per_page);
  }
  return params;
}

/**
 * The API query for one page of the library: finished uploads only, filtered and sorted like the
 * URL says. The same filters narrow a folder's media and the media count of each subfolder.
 */
export function libraryApiParams(
  query: MediaListQuery,
  page: number,
): GetAllUserMediaQueryParams {
  return {
    page,
    per_page: Math.min(query.per_page ?? DEFAULT_MEDIA_PER_PAGE, 50),
    completed: true,
    paginated: true,
    order_by: query.order_by,
    order: query.order,
    ...resourceMediaFilterParams(query),
  };
}
