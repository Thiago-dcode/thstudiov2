import type { JournalListItem } from "@repo/common-lib/types/journal";
import type { Pagination } from "@repo/common-lib/types/response";
import { AppPagination } from "@repo/ui/components/custom/app-pagination";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { JOURNAL_GRID_CLASS } from "@/modules/journals/journal.constants";
import {
  type JournalCategoryTab,
  JournalCategoryTabs,
} from "./journal-category-tabs";
import { JournalSearchForm } from "./journal-search-form";
import { ShowAllJournals } from "./show-all-journals";

const CARD_LINK_CLASS =
  "block min-w-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em";

/**
 * The list body shared by the official index and an artist's journal list: tabs, search, grid,
 * pagination and the empty state. It takes resolved data and href builders, so it knows nothing
 * about which of the two pages it sits in; each page keeps its own shell (header, breadcrumbs,
 * JSON-LD).
 */
export async function JournalsList({
  journals,
  pagination,
  tabs,
  search,
  isFiltered,
  showSearch = true,
  searchAction,
  searchHiddenFields,
  clearSearchHref,
  showAllHref,
  buildPageHref,
  itemHref,
  renderCard,
  emptyText,
}: {
  journals: JournalListItem[];
  pagination?: Pagination;
  /** Empty when there are no categories: no tab row is rendered. */
  tabs: JournalCategoryTab[];
  search: string;
  /** Any category, search or page beyond the first: an empty result then reads as "no results". */
  isFiltered: boolean;
  /** False hides the search form (nothing to search yet). */
  showSearch?: boolean;
  /** Locale-prefixed path the search form submits to. */
  searchAction: string;
  searchHiddenFields?: Record<string, string>;
  /** The current view without `q`. */
  clearSearchHref: string;
  /** The unfiltered list. */
  showAllHref: string;
  /** Locale-prefixed href of a result page. */
  buildPageHref: (page: number) => string;
  /** The entry's href, or `null` when it has no public URL (the card renders unlinked). */
  itemHref: (journal: JournalListItem) => string | null;
  renderCard: (journal: JournalListItem, index: number) => ReactNode;
  /** Shown when the unfiltered list is empty. */
  emptyText: string;
}) {
  const [t, tPagination] = await Promise.all([
    getTranslations("journals"),
    getTranslations("search.pagination"),
  ]);

  const hasControls = tabs.length > 0 || showSearch;

  return (
    <>
      {hasControls ? (
        <div className="mb-8 flex flex-col gap-2 tablet:mb-10 tablet:flex-row tablet:items-center tablet:justify-between tablet:gap-8">
          {tabs.length > 0 ? (
            <JournalCategoryTabs tabs={tabs} ariaLabel={t("tabsAria")} />
          ) : (
            <span />
          )}
          {showSearch ? (
            <JournalSearchForm
              action={searchAction}
              query={search}
              clearHref={clearSearchHref}
              hiddenFields={searchHiddenFields}
              labels={{
                placeholder: t("searchPlaceholder"),
                aria: t("searchLabel"),
                submit: t("searchSubmit"),
                clear: t("searchClear"),
              }}
            />
          ) : null}
        </div>
      ) : null}

      {journals.length > 0 ? (
        <div className="flex w-full flex-col gap-12 tablet:gap-16">
          <section aria-label={t("listAria")} className={JOURNAL_GRID_CLASS}>
            {journals.map((journal, index) => {
              const href = itemHref(journal);
              const card = renderCard(journal, index);
              return href ? (
                <Link key={journal.id} href={href} className={CARD_LINK_CLASS}>
                  {card}
                </Link>
              ) : (
                <div key={journal.id} className="min-w-0">
                  {card}
                </div>
              );
            })}
          </section>

          {pagination && pagination.last_page > 1 ? (
            <AppPagination
              pagination={pagination}
              buildHref={buildPageHref}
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
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-6 pt-6 text-center">
          <p className="m-0! font-serif! text-lg! italic text-text-muted">
            {isFiltered ? t("noResults") : emptyText}
          </p>
          {isFiltered ? (
            <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
              <ShowAllJournals href={showAllHref} />
              {search ? (
                <Link
                  href={clearSearchHref}
                  className="inline-flex min-h-11 items-center text-sm text-text-muted underline underline-offset-4 transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em"
                >
                  {t("searchClear")}
                </Link>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </>
  );
}
