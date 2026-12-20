import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type { PageSearchParams } from "@/lib/seo/core";
import { buildStaticPageMetadata } from "@/lib/seo/static-metadata";
import { officialJournalsPath } from "@/modules/journals/journal.paths";
import { getJournalsPage, resolveJournalsView } from "./journals-index.data";

/**
 * Metadata for `/journals` and `/journals/<category>`. Only `?q=` views and pages beyond the last
 * are `noindex, follow` (no canonical); `?page=N` self-canonicalizes.
 */
export async function buildJournalsIndexMetadata({
  locale,
  categorySlug,
  searchParams,
}: {
  locale: string;
  categorySlug?: string;
  searchParams: PageSearchParams;
}): Promise<Metadata> {
  const { category, search, page } = await resolveJournalsView(
    categorySlug,
    searchParams,
  );

  const [t, response] = await Promise.all([
    getTranslations("journals"),
    getJournalsPage(page, category?.slug ?? "", search),
  ]);

  const journals = response.data ?? [];
  const isBeyondRange = page > 1 && journals.length === 0;

  return buildStaticPageMetadata({
    path: officialJournalsPath(category?.slug),
    title: category
      ? t("categoryMetadata.title", { category: category.name })
      : t("metadata.title"),
    description: category
      ? t("categoryMetadata.description", { category: category.name })
      : t("metadata.description"),
    locale,
    image: journals[0]?.cover_image,
    canonicalQuery: page > 1 && !search ? `?page=${page}` : undefined,
    noindex: search || isBeyondRange ? "follow" : undefined,
  });
}
