import type {
  JournalCategoryFilterItem,
  JournalListItem,
} from "@repo/common-lib/types/journal";
import type { ApiResponse } from "@repo/common-lib/types/response";
import { cache } from "react";
import type { PageSearchParams } from "@/lib/seo/core";
import {
  firstValue,
  JOURNALS_PER_PAGE,
  parsePage,
  parseQuery,
} from "@/modules/journals/journal-list.query";
import userJournalService from "./user-journal.service";

/** The artist's public journal categories (`[]` on error). Request-memoized. */
export const getArtistJournalCategories = cache(
  async (username: string): Promise<JournalCategoryFilterItem[]> => {
    const response = await userJournalService.getCategoriesByUsername(username);
    return response.error ? [] : (response.data ?? []);
  },
);

/** One page of the artist's active journals. Request-memoized, keyed by every argument. */
export const getArtistJournalsPage = cache(
  (
    username: string,
    page: number,
    categorySlug: string,
    search: string,
  ): Promise<ApiResponse<JournalListItem[]>> =>
    userJournalService.getAllByUsername(username, {
      paginated: true,
      is_active: true,
      page,
      per_page: JOURNALS_PER_PAGE,
      ...(categorySlug ? { category_slug: categorySlug } : {}),
      ...(search ? { q: search } : {}),
    }),
);

/**
 * What an artist's journal list shows: their categories, the active category (`?category=`, only
 * when it is one of theirs), and the `q` / `page` filters. One definition for the page and its
 * metadata. An unknown `?category=` is not a 404 (the page exists): `invalidCategory` is set and
 * callers render the empty state without calling the list endpoint.
 */
export async function resolveArtistJournalsView(
  username: string,
  qp: PageSearchParams,
) {
  const categories = await getArtistJournalCategories(username);
  const categoryParam = firstValue(qp.category).trim();
  const category = categoryParam
    ? categories.find((c) => c.slug === categoryParam)
    : undefined;

  return {
    categories,
    category,
    categoryParam,
    invalidCategory: Boolean(categoryParam) && !category,
    search: parseQuery(qp.q),
    page: parsePage(qp.page),
  };
}
