import { AppPagination } from "@repo/ui/components/custom/app-pagination";
import { EditorialHeader } from "@repo/ui/components/custom/editorial";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { cache } from "react";
import { localePrefix } from "@/i18n/routing";
import { type PageSearchParams, resolveLocale } from "@/lib/seo/core";
import { buildOfficialJournalsListJsonLd, JsonLd } from "@/lib/seo/json-ld";
import { buildStaticPageMetadata } from "@/lib/seo/static-metadata";
import journalService from "@/modules/journals/journal.service";
import { OfficialJournalEntry } from "./_components/official-journal-entry";

const JOURNALS_PER_PAGE = 12;

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<PageSearchParams>;
};

function parsePage(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = value ? Number.parseInt(value, 10) : 1;
  return Number.isFinite(parsed) && parsed > 1 ? parsed : 1;
}

const getJournalsPage = cache((page: number) =>
  journalService.findAllPublic({
    paginated: true,
    page,
    per_page: JOURNALS_PER_PAGE,
  }),
);

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale } = await params;
  const qp = await searchParams;
  const page = parsePage(qp.page);

  const [t, response] = await Promise.all([
    getTranslations("journals"),
    getJournalsPage(page),
  ]);

  return buildStaticPageMetadata({
    path: "/journals",
    title: t("metadata.title"),
    description: t("metadata.description"),
    locale,
    image: response.data?.[0]?.cover_image,
    canonicalQuery: page > 1 ? `?page=${page}` : undefined,
  });
}

export default async function OfficialJournalsPage({
  params,
  searchParams,
}: Props) {
  const { locale } = await params;
  const qp = await searchParams;
  const page = parsePage(qp.page);

  const [t, tPagination, response] = await Promise.all([
    getTranslations("journals"),
    getTranslations("search.pagination"),
    getJournalsPage(page),
  ]);

  const journals = response.data ?? [];
  const pagination = !response.error
    ? (response.pagination ?? undefined)
    : undefined;

  const listBasePath = `${localePrefix(resolveLocale(locale))}/journals`;
  const buildPaginationHref = (targetPage: number) =>
    targetPage <= 1 ? listBasePath : `${listBasePath}?page=${targetPage}`;

  // Masthead qualifier is real data: the month of the newest entry on this page.
  const newest = journals[0];
  const newestDate = newest
    ? new Date(newest.published_at ?? newest.created_at)
    : null;
  const issue =
    newestDate && !Number.isNaN(newestDate.getTime())
      ? new Intl.DateTimeFormat(locale, {
          month: "long",
          year: "numeric",
          timeZone: "UTC",
        }).format(newestDate)
      : undefined;

  // Editorial sequence on page 1: one lead story, two features, then quieter entries.
  // Later pages are a plain continuation, so they skip the lead and features.
  const isFirstPage = page === 1;
  const lead = isFirstPage ? journals[0] : undefined;
  const features = isFirstPage ? journals.slice(1, 3) : [];
  const rest = isFirstPage ? journals.slice(3) : journals;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-16 px-5 py-20 tablet:gap-20 tablet:px-10 tablet:py-28">
      <JsonLd
        data={buildOfficialJournalsListJsonLd(locale, {
          name: t("metadata.title"),
          description: t("metadata.description"),
          items: journals.map((j) => ({
            name: j.title,
            path: `/journals/${encodeURIComponent(j.slug)}`,
            image: j.cover_image,
          })),
        })}
      />

      <EditorialHeader
        align="center"
        as="h1"
        size="page"
        label={t("label")}
        qualifier={issue}
        title={t("title")}
        standfirst={t("subtitle")}
      />

      {journals.length > 0 ? (
        <div className="flex w-full flex-col gap-20 tablet:gap-28">
          <section
            aria-label={t("listAria")}
            className="flex flex-col gap-20 tablet:gap-28"
          >
            {lead ? (
              <OfficialJournalEntry
                journal={lead}
                locale={locale}
                bylineLabel={t("bylineLabel")}
                variant="lead"
                priority
              />
            ) : null}

            {features.length > 0 ? (
              <div className="grid grid-cols-1 gap-x-10 gap-y-16 border-t border-border pt-12 tablet:grid-cols-2 tablet:pt-16">
                {features.map((journal) => (
                  <OfficialJournalEntry
                    key={journal.id}
                    journal={journal}
                    locale={locale}
                    bylineLabel={t("bylineLabel")}
                    variant="feature"
                  />
                ))}
              </div>
            ) : null}

            {rest.length > 0 ? (
              <div className="grid grid-cols-1 gap-x-10 gap-y-14 border-t border-border pt-12 tablet:grid-cols-2 tablet:pt-16 laptop:grid-cols-3">
                {rest.map((journal, index) => (
                  <OfficialJournalEntry
                    key={journal.id}
                    journal={journal}
                    locale={locale}
                    bylineLabel={t("bylineLabel")}
                    priority={!isFirstPage && index < 3}
                  />
                ))}
              </div>
            ) : null}
          </section>

          {pagination && pagination.last_page > 1 ? (
            <AppPagination
              pagination={pagination}
              buildHref={buildPaginationHref}
              labels={{
                previous: tPagination("previous"),
                next: tPagination("next"),
                previousAria: tPagination("previousAria"),
                nextAria: tPagination("nextAria"),
              }}
            />
          ) : null}
        </div>
      ) : (
        <div className="mx-auto w-full max-w-3xl border-t border-border pt-10 text-center">
          <p className="font-serif! text-lg! italic text-text-muted">
            {t("empty")}
          </p>
        </div>
      )}
    </div>
  );
}
