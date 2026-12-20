import type { JournalListItem } from "@repo/common-lib/types/journal";
import { getTranslations } from "next-intl/server";
import { localePrefix } from "@/i18n/routing";
import { PublicBreadcrumbs } from "@/lib/components/public-breadcrumbs";
import { type PageSearchParams, resolveLocale } from "@/lib/seo/core";
import {
  artistDisplayName,
  buildOfficialJournalsListJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { JournalCard } from "@/modules/journals/components/journal-card";
import { JournalsList } from "@/modules/journals/components/journals-list";
import {
  officialJournalPath,
  officialJournalsPath,
  primaryCategory,
} from "@/modules/journals/journal.paths";
import { journalListHref } from "@/modules/journals/journal-list.query";
import { getJournalsPage, resolveJournalsView } from "./journals-index.data";

/**
 * The shell shared by `/journals` and `/journals/<category>`: JSON-LD, sr-only h1 and breadcrumbs
 * around the shared `JournalsList` body. The routes only pick `categorySlug`.
 */
export async function JournalsIndexView({
  locale,
  categorySlug,
  searchParams,
}: {
  locale: string;
  categorySlug?: string;
  searchParams: PageSearchParams;
}) {
  const { categories, category, search, page } = await resolveJournalsView(
    categorySlug,
    searchParams,
  );

  const [t, response] = await Promise.all([
    getTranslations("journals"),
    getJournalsPage(page, category?.slug ?? "", search),
  ]);

  const journals = response.data ?? [];
  const pagination = !response.error
    ? (response.pagination ?? undefined)
    : undefined;
  const isFiltered = Boolean(category || search || page > 1);

  const listPath = officialJournalsPath(category?.slug);
  const prefixedListPath = `${localePrefix(resolveLocale(locale))}${listPath}`;
  const indexPath = officialJournalsPath();

  const tabs =
    categories.length > 0
      ? [
          {
            key: "all",
            label: t("all"),
            href: journalListHref(indexPath, { q: search }),
            active: !category,
          },
          ...categories.map((c) => ({
            key: c.slug,
            label: c.name,
            href: journalListHref(officialJournalsPath(c.slug), { q: search }),
            active: c.slug === category?.slug,
          })),
        ]
      : [];

  const crumbs = [
    { url: indexPath, title: t("label"), isActive: !category },
    ...(category
      ? [{ url: listPath, title: category.name, isActive: true }]
      : []),
  ];

  // The viewed category, else the primary one; none means the entry has no public URL.
  const itemHref = (journal: JournalListItem) => {
    const through = category?.slug ?? primaryCategory(journal);
    return through ? officialJournalPath(through, journal.slug) : null;
  };

  const renderCard = (journal: JournalListItem, index: number) => (
    <JournalCard
      journal={journal}
      locale={locale}
      headingAs="h2"
      authorLabel={artistDisplayName(journal.author)}
      priority={index < 2}
    />
  );

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col px-5 py-6 tablet:px-10 tablet:py-10">
      {!search ? (
        <JsonLd
          data={buildOfficialJournalsListJsonLd(locale, {
            name: category
              ? t("categoryMetadata.title", { category: category.name })
              : t("metadata.title"),
            description: category
              ? t("categoryMetadata.description", { category: category.name })
              : t("metadata.description"),
            path: listPath,
            parents: category
              ? [{ name: t("label"), path: indexPath }]
              : undefined,
            items: journals.flatMap((j) => {
              const href = itemHref(j);
              return href
                ? [{ name: j.title, path: href, image: j.cover_image }]
                : [];
            }),
          })}
        />
      ) : null}

      <h1 className="sr-only">
        {category
          ? t("categoryHeading", { category: category.name })
          : t("label")}
      </h1>

      <PublicBreadcrumbs ariaLabel={t("breadcrumbAria")} items={crumbs} />

      <JournalsList
        journals={journals}
        pagination={pagination}
        tabs={tabs}
        search={search}
        isFiltered={isFiltered}
        searchAction={prefixedListPath}
        clearSearchHref={listPath}
        showAllHref={indexPath}
        buildPageHref={(targetPage) =>
          journalListHref(prefixedListPath, { q: search, page: targetPage })
        }
        itemHref={itemHref}
        renderCard={renderCard}
        emptyText={t("empty")}
      />
    </div>
  );
}
