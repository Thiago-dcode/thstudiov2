import type { Metadata } from "next";
import type { PageSearchParams } from "@/lib/seo/core";
import { buildJournalsIndexMetadata } from "../_components/journals-index.metadata";
import { JournalsIndexView } from "../_components/journals-index.view";

type Props = {
  params: Promise<{ locale: string; category: string }>;
  searchParams: Promise<PageSearchParams>;
};

// An unknown category is a real 404 (`notFound()` in `resolveJournalsView`), rendered by
// `../not-found.tsx`.
export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, category } = await params;
  return buildJournalsIndexMetadata({
    locale,
    categorySlug: category,
    searchParams: await searchParams,
  });
}

export default async function OfficialJournalCategoryPage({
  params,
  searchParams,
}: Props) {
  const { locale, category } = await params;
  return (
    <JournalsIndexView
      locale={locale}
      categorySlug={category}
      searchParams={await searchParams}
    />
  );
}
