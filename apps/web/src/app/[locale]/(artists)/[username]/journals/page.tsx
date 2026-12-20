import {
  artistJournalPath,
  artistListPath,
} from "@repo/common-lib/utils/artist-path";
import { normalizeUsername } from "@repo/common-lib/utils/username";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { buildArtistListMetadata } from "@/app/[locale]/(artists)/__components/artist-list-metadata";
import Artist from "@/app/[locale]/(artists)/__components/artist-page.component";
import { getContactSubject } from "@/app/[locale]/(artists)/__components/contact-subject";
import { localePrefix } from "@/i18n/routing";
import {
  type PageSearchParams,
  resolveLocale,
  resolveUsername,
} from "@/lib/seo/core";
import {
  artistDisplayName,
  buildArtistListJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { JournalCard } from "@/modules/journals/components/journal-card";
import { JournalsList } from "@/modules/journals/components/journals-list";
import { journalListHref } from "@/modules/journals/journal-list.query";
import {
  getArtistJournalsPage,
  resolveArtistJournalsView,
} from "@/modules/user-journals/get-artist-journals";
import { getArtistProfile } from "@/modules/users/get-artist-share-ready";

type Props = {
  params: Promise<{ locale: string; username: string }>;
  searchParams: Promise<PageSearchParams>;
};

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, username: rawUsername } = await params;
  await resolveUsername(locale, rawUsername, "/journals", searchParams);
  const username = normalizeUsername(rawUsername);
  const { categoryParam, category, invalidCategory, search, page } =
    await resolveArtistJournalsView(username, await searchParams);

  // An unknown category has nothing to list: skip the call.
  const { data: journals } = invalidCategory
    ? { data: [] }
    : await getArtistJournalsPage(username, page, category?.slug ?? "", search);

  const filtered = Boolean(search || categoryParam);

  return buildArtistListMetadata({
    kind: "journals",
    locale,
    username,
    count: journals?.length ?? 0,
    image: journals?.[0]?.cover_image,
    canonicalQuery: page > 1 && !filtered ? `?page=${page}` : undefined,
    filtered,
  });
}

export default async function Page({ params, searchParams }: Props) {
  const { locale, username: rawUsername } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, rawUsername, "/journals", searchParams);
  const username = normalizeUsername(rawUsername);
  const { categories, category, categoryParam, invalidCategory, search, page } =
    await resolveArtistJournalsView(username, await searchParams);

  const [t, tJournals, response, profile] = await Promise.all([
    getTranslations("artists.journals"),
    getTranslations("journals"),
    invalidCategory
      ? Promise.resolve(null)
      : getArtistJournalsPage(username, page, category?.slug ?? "", search),
    getArtistProfile(username),
  ]);

  const journals = response?.data ?? [];
  const pagination =
    response && !response.error
      ? (response.pagination ?? undefined)
      : undefined;
  const name = profile ? artistDisplayName(profile) : `@${username}`;
  const contactSubject = await getContactSubject("journals", name);

  const listPath = artistListPath(username, "journals");
  const prefixedListPath = `${localePrefix(resolveLocale(locale))}${listPath}`;
  const isFiltered = Boolean(categoryParam || search || page > 1);

  const tabs =
    categories.length > 0
      ? [
          {
            key: "all",
            label: tJournals("all"),
            href: journalListHref(listPath, { q: search }),
            active: !categoryParam,
          },
          ...categories.map((c) => ({
            key: c.slug,
            label: c.name,
            href: journalListHref(listPath, { category: c.slug, q: search }),
            active: c.slug === category?.slug,
          })),
        ]
      : [];

  return (
    <Artist.Container>
      {profile?.is_share_ready &&
        journals.length > 0 &&
        !search &&
        !categoryParam && (
          <JsonLd
            data={buildArtistListJsonLd({ username, name }, locale, {
              path: listPath,
              name: t("listTitle", { name }),
              items: journals.map((j) => ({
                name: j.title,
                path: artistJournalPath(username, j.slug),
                image: j.cover_image,
              })),
            })}
          />
        )}

      <Artist.Breadcrumbs
        username={username}
        items={[
          {
            url: listPath,
            title: t("pageTitle"),
            isActive: !category,
          },
          ...(category
            ? [{ url: listPath, title: category.name, isActive: true }]
            : []),
        ]}
      />

      <Artist.Header
        resource={{
          title: t("pageTitle"),
          description: t("listIntro", { name }),
        }}
      />

      <JournalsList
        journals={journals}
        pagination={pagination}
        tabs={tabs}
        search={search}
        isFiltered={isFiltered || invalidCategory}
        showSearch={journals.length > 0 || isFiltered || invalidCategory}
        searchAction={prefixedListPath}
        searchHiddenFields={category ? { category: category.slug } : undefined}
        clearSearchHref={journalListHref(listPath, {
          category: category?.slug,
        })}
        showAllHref={listPath}
        buildPageHref={(targetPage) =>
          journalListHref(prefixedListPath, {
            category: category?.slug,
            q: search,
            page: targetPage,
          })
        }
        itemHref={(journal) => artistJournalPath(username, journal.slug)}
        renderCard={(journal) => (
          <JournalCard journal={journal} locale={locale} headingAs="h2" />
        )}
        emptyText={t("empty")}
      />

      <Artist.Footer contactSubject={contactSubject} />
    </Artist.Container>
  );
}
