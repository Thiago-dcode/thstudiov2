import type { Metadata } from "next";
import type { PageSearchParams } from "@/lib/seo/core";
import { buildJournalsIndexMetadata } from "./_components/journals-index.metadata";
import { JournalsIndexView } from "./_components/journals-index.view";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<PageSearchParams>;
};

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale } = await params;
  return buildJournalsIndexMetadata({
    locale,
    searchParams: await searchParams,
  });
}

export default async function OfficialJournalsPage({
  params,
  searchParams,
}: Props) {
  const { locale } = await params;
  return (
    <JournalsIndexView locale={locale} searchParams={await searchParams} />
  );
}
