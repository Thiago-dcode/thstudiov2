import {
  artistJournalPath,
  artistListPath,
} from "@repo/common-lib/utils/artist-path";
import { normalizeUsername } from "@repo/common-lib/utils/username";
import { AppPagination } from "@repo/ui/components/custom/app-pagination";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { buildArtistListMetadata } from "@/app/[locale]/(artists)/__components/artist-list-metadata";
import Artist from "@/app/[locale]/(artists)/__components/artist-page.component";
import { JOURNAL_GRID_CLASS } from "@/app/[locale]/(artists)/__components/artist-sections.constants";
import { getContactSubject } from "@/app/[locale]/(artists)/__components/contact-subject";
import { Link } from "@/i18n/navigation";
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
import userJournalService from "@/modules/user-journals/user-journal.service";
import { getArtistProfile } from "@/modules/users/get-artist-share-ready";

const JOURNALS_PER_PAGE = 12;

type Props = {
  params: Promise<{ locale: string; username: string }>;
  searchParams: Promise<PageSearchParams>;
};

function parsePage(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  const parsed = value ? Number.parseInt(value, 10) : 1;
  return Number.isFinite(parsed) && parsed > 1 ? parsed : 1;
}

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, username: rawUsername } = await params;
  await resolveUsername(locale, rawUsername, "/journals", searchParams);
  const username = normalizeUsername(rawUsername);
  const qp = await searchParams;
  const page = parsePage(qp.page);

  const { data: journals } = await userJournalService.getAllByUsername(
    username,
    {
      paginated: true,
      is_active: true,
      page,
      per_page: JOURNALS_PER_PAGE,
    },
  );

  return buildArtistListMetadata({
    kind: "journals",
    locale,
    username,
    count: journals?.length ?? 0,
    image: journals?.[0]?.cover_image,
    canonicalQuery: page > 1 ? `?page=${page}` : undefined,
  });
}

export default async function Page({ params, searchParams }: Props) {
  const { locale, username: rawUsername } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, rawUsername, "/journals", searchParams);
  const username = normalizeUsername(rawUsername);
  const qp = await searchParams;
  const page = parsePage(qp.page);

  const [t, tPagination, response, profile] = await Promise.all([
    getTranslations("artists.journals"),
    getTranslations("search.pagination"),
    userJournalService.getAllByUsername(username, {
      paginated: true,
      is_active: true,
      page,
      per_page: JOURNALS_PER_PAGE,
    }),
    getArtistProfile(username),
  ]);

  const journals = response.data || [];
  const pagination = !response.error
    ? (response.pagination ?? undefined)
    : undefined;
  const name = profile ? artistDisplayName(profile) : `@${username}`;
  const contactSubject = await getContactSubject("journals", name);

  const listBasePath = `${localePrefix(resolveLocale(locale))}${artistListPath(username, "journals")}`;
  const buildPaginationHref = (targetPage: number) =>
    targetPage <= 1 ? listBasePath : `${listBasePath}?page=${targetPage}`;

  return (
    <Artist.Container>
      {profile?.is_share_ready && journals.length > 0 && (
        <JsonLd
          data={buildArtistListJsonLd({ username, name }, locale, {
            path: artistListPath(username, "journals"),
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
            url: artistListPath(username, "journals"),
            title: t("pageTitle"),
            isActive: true,
          },
        ]}
      />

      <Artist.Header
        resource={{
          title: t("pageTitle"),
          description: t("listIntro", { name }),
        }}
      />

      {journals.length > 0 ? (
        <div className="flex flex-col gap-12">
          <section className={JOURNAL_GRID_CLASS}>
            {journals.map((journal) => (
              <Link
                key={journal.id}
                href={artistJournalPath(username, journal.slug)}
                className="block w-full min-w-0"
              >
                <JournalCard journal={journal} locale={locale} headingAs="h2" />
              </Link>
            ))}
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
        <div className="flex min-h-[40vh] items-center justify-center border-t border-border font-serif text-lg italic text-text-muted">
          {t("empty")}
        </div>
      )}

      <Artist.Footer contactSubject={contactSubject} />
    </Artist.Container>
  );
}
