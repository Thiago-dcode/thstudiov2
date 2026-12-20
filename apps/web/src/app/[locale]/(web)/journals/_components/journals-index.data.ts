import { notFound } from "next/navigation";
import { cache } from "react";
import type { PageSearchParams } from "@/lib/seo/core";
import journalService from "@/modules/journals/journal.service";
import {
  JOURNALS_PER_PAGE,
  parsePage,
  parseQuery,
} from "@/modules/journals/journal-list.query";

export const getCategories = cache(async () => {
  const response = await journalService.findPublicCategories();
  return response.error ? [] : (response.data ?? []);
});

export const getJournalsPage = cache(
  (page: number, categorySlug: string, search: string) =>
    journalService.findAllPublic({
      paginated: true,
      page,
      per_page: JOURNALS_PER_PAGE,
      ...(categorySlug ? { category_slug: categorySlug } : {}),
      ...(search ? { q: search } : {}),
    }),
);

/**
 * What a list view shows: the public categories, the active category (404 when `categorySlug` is not
 * one of them), and the `q` / `page` filters. One definition for the page and its metadata.
 */
export async function resolveJournalsView(
  categorySlug: string | undefined,
  qp: PageSearchParams,
) {
  const categories = await getCategories();
  const category = categorySlug
    ? categories.find((c) => c.slug === categorySlug)
    : undefined;
  if (categorySlug && !category) notFound();

  return {
    categories,
    category,
    search: parseQuery(qp.q),
    page: parsePage(qp.page),
  };
}
