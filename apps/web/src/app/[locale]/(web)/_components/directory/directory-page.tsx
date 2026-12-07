import "server-only";
import type { CategoryBase } from "@repo/common-lib/types/category";
import type { PortfolioIndexRequest } from "@repo/common-lib/types/portfolio";
import type { Pagination } from "@repo/common-lib/types/response";
import type { ArtistIndexRequest } from "@repo/common-lib/types/user";
import {
  artistPath,
  artistPortfolioPath,
} from "@repo/common-lib/utils/artist-path";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { AppPagination } from "@repo/ui/components/custom/app-pagination";
import { EDITORIAL_LABEL_CLASS } from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import Artist from "@/app/[locale]/(artists)/__components/artist-page.component";
import { isDirectoryOpen } from "@/lib/directory-visibility";
import { buildDirectoryJsonLd, JsonLd } from "@/lib/seo/json-ld";
import { buildStaticPageMetadata } from "@/lib/seo/static-metadata";
import categoriesService from "@/modules/categories/categories.service";
import { GetCategoriesProvider } from "@/modules/categories/providers/getCategories.provider";
import portfolioService from "@/modules/portfolios/portfolio.service";
import usersService from "@/modules/users/users.service";
import { ArtistsGrid } from "./artists-grid";
import { FilterSearch } from "./filter-search";
import { FiltersProvider } from "./filters.provider";
import { NearMeSessionCleaner } from "./near-me-session-cleaner";
import { PortfoliosGrid } from "./portfolios-grid";
import {
  buildSearchRequest,
  filtersToQuery,
  type SearchResult,
  type SearchSegment,
} from "./search.utils";
import { SearchNearMeButton } from "./search-near-me-button";
import { SearchSegmentToggle } from "./search-segment-toggle";

/** Query params that narrow the result set (anything but pagination). */
const FILTER_PARAMS = [
  "search",
  "categories",
  "country",
  "state",
  "city",
  "lat",
  "lng",
  "radius_km",
  "per_page",
] as const;

type DirectoryRouteProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** `generateMetadata` for the `/artists` and `/portfolios` directory hubs. */
export async function directoryMetadata(
  search: SearchSegment,
  { params, searchParams }: DirectoryRouteProps,
) {
  const { locale } = await params;
  // A directory with a handful of artists reads as an empty platform: closed until there are enough.
  if (!(await isDirectoryOpen())) notFound();

  const t = await getTranslations("search");
  const query = await searchParams;
  const request = buildSearchRequest(query);
  const isFiltered = FILTER_PARAMS.some((key) => query[key] !== undefined);
  const page = request.page && request.page > 1 ? request.page : undefined;

  return buildStaticPageMetadata({
    path: `/${search}`,
    // Each segment has its own title/description — `/portfolios` used to ship `/artists`' pair.
    title:
      search === "artists" ? t("page.titleArtists") : t("page.titlePortfolios"),
    titleAbsolute: true,
    description:
      search === "artists"
        ? t("page.descriptionArtists")
        : t("page.descriptionPortfolios"),
    locale,
    // Filtered/searched variants are internal search results: out of the index (Google's guidance),
    // but still followed so the artists they list stay reachable.
    ...(isFiltered ? { noindex: "follow" as const } : {}),
    // Pagination self-canonicalizes. Canonicalizing page 2+ to page 1 told Google to drop them —
    // and with them the only crawl path to every artist past the first page.
    ...(page && !isFiltered ? { canonicalQuery: `?page=${page}` } : {}),
  });
}

/**
 * Always fetches, filters or not.
 *
 * `/artists` and `/portfolios` — the canonical, indexable, sitemap-listed directory URLs — used to
 * short-circuit to an empty result whenever there was no query string, so the bare URLs served a
 * 200 with zero results, zero pagination and zero links. They were indexable dead ends and the
 * only crawlable entry point into the artist and portfolio pages, which meant the entire catalogue
 * hung off links that were never rendered. Fetching the unfiltered first page turns both into real
 * hub pages.
 */
async function fetchSearchResults(
  segment: SearchSegment,
  request: ArtistIndexRequest,
): Promise<SearchResult> {
  const paginatedRequest = {
    ...request,
    per_page: Math.min(request.per_page || 30, 50),
    page: request.page || 1,
    paginated: true,
  };

  if (segment === "portfolios") {
    const portfolioRequest: PortfolioIndexRequest = {
      ...paginatedRequest,
      is_active: true,
    };
    const response = await portfolioService.findAll(portfolioRequest);
    const items =
      !response || response.error || !response.data ? [] : response.data;
    return { type: "portfolios", items, response };
  }

  const response = await usersService.findAll(paginatedRequest);
  const items =
    !response || response.error || !response.data ? [] : response.data;
  return { type: "artists", items, response };
}

/**
 * The `/artists` and `/portfolios` directory hubs. They used to be one `[search]` dynamic segment,
 * but artist profiles now own the root dynamic segment (`/{username}`), so each hub is a static
 * route that renders this with a fixed `segment`.
 */
export async function DirectoryPage({
  segment: search,
  params: routeParams,
  searchParams,
}: DirectoryRouteProps & { segment: SearchSegment }) {
  // Load translations for the search namespace
  const t = await getTranslations("search");

  const { locale } = await routeParams;
  if (!(await isDirectoryOpen())) {
    notFound();
  }

  const params = await searchParams;
  const sharedRequest = buildSearchRequest(params);
  const hasLocationFilter =
    sharedRequest.lat != null ||
    sharedRequest.lng != null ||
    sharedRequest.radius_km != null;

  const result = await fetchSearchResults(search, sharedRequest);

  const pagination: Pagination | undefined =
    result.response && !result.response.error
      ? (result.response.pagination ?? undefined)
      : undefined;
  const totalCount = pagination?.total_count ?? result.items.length;

  const buildPaginationHref = (page: number) =>
    queryParamBuilder(
      `/${search}`,
      filtersToQuery({ ...sharedRequest, page }),
      { arrayStyle: "commas" },
    );
  let categories: CategoryBase[] = [];
  if (sharedRequest.categories?.length) {
    const categoriesResult = await categoriesService.getAll({
      slugs: sharedRequest.categories,
    });
    categories = categoriesResult.data || [];
  }
  const searchQuery = sharedRequest.search?.trim();
  const resultsForSearchSuffix =
    searchQuery !== undefined && searchQuery !== ""
      ? t("page.results.forQuery", { query: searchQuery })
      : "";

  // Determine the segment label for translations (artists/portfolios)
  const segmentLabel =
    search === "artists" ? t("segments.artists") : t("segments.portfolios");

  const errorMessage =
    result.response?.error?.message || t("page.errorMessage"); // fallback

  // An enumerable list of what this page shows — the shape answer engines use for "artists in X".
  const directoryJsonLd = buildDirectoryJsonLd(locale, {
    path: `/${search}`,
    name:
      search === "artists"
        ? t("page.headingArtists")
        : t("page.headingPortfolios"),
    items:
      result.type === "artists"
        ? result.items.map((a) => ({
            name:
              [a.name, a.surname].filter(Boolean).join(" ") || `@${a.username}`,
            path: artistPath(a.username),
            image: a.avatar,
          }))
        : result.items.map((p) => ({
            name: p.title,
            path: artistPortfolioPath(p.artist.username, p.slug),
            image: p.thumbnail,
          })),
  });

  return (
    <Artist.Container
      className={cn("flex h-full w-full flex-col justify-start")}
    >
      {result.items.length > 0 && <JsonLd data={directoryJsonLd} />}
      <div className="mb-4 flex flex-col items-start gap-3 tablet:mb-6 tablet:flex-row tablet:items-center tablet:justify-between">
        {/* A real heading + one line of intro: "Searching for Artists" said nothing about what the
            hub offers, and the page had no body copy at all. */}
        {/* <Artist.Header
          title={
            search === "artists"
              ? t("page.headingArtists")
              : t("page.headingPortfolios")
          }
          description={
            search === "artists"
              ? t("page.introArtists")
              : t("page.introPortfolios")
          }
        /> */}
        <SearchSegmentToggle active={search} filters={sharedRequest} />
      </div>
      <FiltersProvider
        segment={search}
        params={sharedRequest}
        defaultCategoriesSelected={categories}
      >
        <GetCategoriesProvider initialCategories={categories}>
          <div>
            <NearMeSessionCleaner />
            <FilterSearch />
            {result.response?.error ? (
              <section
                aria-labelledby="search-error-heading"
                className="mx-auto flex w-full min-w-0 max-w-2xl flex-col items-center gap-2 border-t border-border pt-4 text-center tablet:max-w-3xl"
                role="alert"
              >
                <h2
                  id="search-error-heading"
                  className="text-sm font-medium tracking-wide text-error"
                >
                  {t("page.errorHeading", { segment: segmentLabel })}
                </h2>
                <p className="text-sm text-text-muted">{errorMessage}</p>
              </section>
            ) : result.items.length ? (
              <section
                aria-labelledby="search-results-heading"
                className="flex w-full flex-col gap-4 pt-4"
              >
                {/* h2, not h5: the page's only other headings are h1 (Artist.Header) and the h2s in
                    the sibling error/empty branches — an h5 here skipped three levels. */}
                <h2
                  id="search-results-heading"
                  className={EDITORIAL_LABEL_CLASS}
                >
                  {/* Pluralization handled by next-intl in the translation key */}
                  {search === "portfolios"
                    ? t("page.results.foundPortfolios", {
                        count: totalCount,
                        suffix: resultsForSearchSuffix,
                      })
                    : t("page.results.foundArtists", {
                        count: totalCount,
                        suffix: resultsForSearchSuffix,
                      })}
                </h2>
                <div className="flex flex-col gap-4">
                  {result.type === "artists" && (
                    <ArtistsGrid artists={result.items} />
                  )}
                  {result.type === "portfolios" && (
                    <PortfoliosGrid portfolios={result.items} />
                  )}
                  {pagination && (
                    <AppPagination
                      pagination={pagination}
                      buildHref={buildPaginationHref}
                      labels={{
                        previous: t("pagination.previous"),
                        next: t("pagination.next"),
                        previousAria: t("pagination.previousAria"),
                        nextAria: t("pagination.nextAria"),
                      }}
                    />
                  )}
                </div>
              </section>
            ) : (
              <section className="mx-auto flex w-full min-w-0 max-w-2xl flex-col items-center gap-4 pt-8 text-center tablet:max-w-3xl">
                {/* Shown unconditionally now: with the unfiltered fetch in place, an empty result
                    means the catalogue really is empty, and a 200 with no text at all is exactly
                    the thin page a crawler penalises. */}
                <div className="flex flex-col items-center gap-2">
                  <h2 className="text-sm font-medium tracking-wide text-text">
                    {t("page.empty.heading", {
                      segment: segmentLabel,
                      suffix: resultsForSearchSuffix,
                    })}
                  </h2>
                  <output className="text-sm text-text-muted">
                    {t("page.empty.output", {
                      segment: segmentLabel,
                      end: hasLocationFilter
                        ? "."
                        : ` ${t("page.empty.lookNear", { segment: segmentLabel })}`,
                    })}
                  </output>
                </div>
                {!hasLocationFilter && (
                  <SearchNearMeButton clearPreviousFilters />
                )}
              </section>
            )}
          </div>
        </GetCategoriesProvider>
      </FiltersProvider>
    </Artist.Container>
  );
}
