import {
  artistJournalPath,
  artistListPath,
  artistPath,
} from "@repo/common-lib/utils/artist-path";
import { tiptapToPlainText } from "@repo/common-lib/utils/tiptap";
import { normalizeUsername } from "@repo/common-lib/utils/username";
import {
  EDITORIAL_LABEL_CLASS,
  EDITORIAL_LINK_CLASS,
  EDITORIAL_STANDFIRST_CLASS,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { Pencil } from "lucide-react";
import type { Metadata } from "next";
import NextImage from "next/image";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArtistNeighboursNav } from "@/app/[locale]/(artists)/__components/artist-neighbours-nav";
import Artist from "@/app/[locale]/(artists)/__components/artist-page.component";
import { getContactSubject } from "@/app/[locale]/(artists)/__components/contact-subject";
import { Link } from "@/i18n/navigation";
import {
  isMissingResponse,
  type PageSearchParams,
  resolveUsername,
} from "@/lib/seo/core";
import {
  artistDisplayName,
  buildJournalJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { buildStaticPageMetadata } from "@/lib/seo/static-metadata";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import { JournalContent } from "@/modules/journals/components/journal-content";
import { getPublicUserJournal } from "@/modules/user-journals/get-public-user-journal";
import { getArtistProfile } from "@/modules/users/get-artist-share-ready";

type Props = {
  params: Promise<{ locale: string; username: string; slug: string }>;
  searchParams: Promise<PageSearchParams>;
};

function toIsoDate(value?: Date | string | null): string | undefined {
  if (!value) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function formatEditorialDate(
  value: Date | string,
  locale: string,
): string | null {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function utcDayKey(value?: Date | string | null): string | null {
  const iso = toIsoDate(value);
  return iso ? iso.slice(0, 10) : null;
}

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, username: rawUsername, slug } = await params;
  await resolveUsername(locale, rawUsername, `/journals/${slug}`, searchParams);
  const username = normalizeUsername(rawUsername);

  const [response, profile] = await Promise.all([
    getPublicUserJournal(username, slug),
    getArtistProfile(username),
  ]);

  if (isMissingResponse(response)) notFound();
  const journal = response.data;
  if (!journal || journal.is_official) notFound();

  const noindex = !profile?.is_share_ready || !journal.is_active;
  const authorName = artistDisplayName(journal.author);
  const description =
    journal.seo_description?.trim() || tiptapToPlainText(journal.content);
  const publishedTime = toIsoDate(journal.published_at ?? journal.created_at);
  const modifiedTime = toIsoDate(
    journal.updated_at ?? journal.published_at ?? journal.created_at,
  );
  const tags = journal.categories.map((c) => c.name).filter(Boolean);

  return buildStaticPageMetadata({
    path: artistJournalPath(username, journal.slug),
    title: journal.seo_title?.trim() || journal.title,
    description,
    locale,
    image: noindex
      ? null
      : journal.cover_image || profile?.banner || profile?.avatar,
    ogType: "article",
    article: {
      publishedTime,
      modifiedTime,
      authors: [authorName],
      tags: tags.length ? tags : undefined,
    },
    noindex,
  });
}

export default async function Page({ params, searchParams }: Props) {
  const { locale, username: rawUsername, slug } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, rawUsername, `/journals/${slug}`, searchParams);
  const username = normalizeUsername(rawUsername);

  const [t, tEdit, response, userAuth, profile] = await Promise.all([
    getTranslations("artists.journals"),
    getTranslations("artists.editAria"),
    getPublicUserJournal(username, slug),
    userSession(),
    getArtistProfile(username),
  ]);

  if (isMissingResponse(response)) notFound();
  const journal = response.data;
  if (!journal || journal.is_official) notFound();

  const canEdit = userAuth?.id === journal.user_id;
  if (!journal.is_active && !canEdit && userAuth?.role?.name !== "ADMIN") {
    notFound();
  }

  const authorName = artistDisplayName(journal.author);
  const authorProfession =
    journal.author.profession?.trim() || profile?.profession?.trim();
  const authorAvatar = journal.author.avatar || profile?.avatar || null;
  const artist = { username, name: authorName };
  const contactSubject = await getContactSubject("journal", journal.title);

  const publishedRaw = journal.published_at ?? journal.created_at;
  const publishedIso = toIsoDate(publishedRaw);
  const publishedFormatted = publishedIso
    ? formatEditorialDate(publishedRaw, locale)
    : null;
  const updatedIso = toIsoDate(journal.updated_at);
  const updatedFormatted = updatedIso
    ? formatEditorialDate(journal.updated_at, locale)
    : null;
  const showUpdated =
    Boolean(updatedIso && updatedFormatted) &&
    utcDayKey(publishedRaw) !== utcDayKey(journal.updated_at);

  const categoryNames = journal.categories
    .map((c) => c.name?.trim())
    .filter((name): name is string => Boolean(name));

  return (
    <Artist.Container>
      {profile?.is_share_ready && journal.is_active && (
        <JsonLd
          data={buildJournalJsonLd(journal, artist, locale, t("pageTitle"))}
        />
      )}

      <Artist.Breadcrumbs
        username={username}
        items={[
          {
            url: artistListPath(username, "journals"),
            title: t("pageTitle"),
            isActive: false,
          },
          {
            url: artistJournalPath(username, journal.slug),
            title: journal.title,
            isActive: true,
          },
        ]}
      />

      <article className="mx-auto w-full max-w-6xl">
        <header className="flex w-full flex-col gap-5">
          {categoryNames.length > 0 || canEdit ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              {categoryNames.length > 0 ? (
                <p className={EDITORIAL_LABEL_CLASS}>
                  {categoryNames.map((name, idx) => (
                    <span key={name}>
                      {idx > 0 ? (
                        <span
                          aria-hidden="true"
                          className="mx-2 text-text-muted/50"
                        >
                          /
                        </span>
                      ) : null}
                      {name}
                    </span>
                  ))}
                </p>
              ) : (
                <span />
              )}

              {canEdit ? (
                <Link
                  href={`/atelier/journal/edit/${journal.slug}`}
                  className={cn(
                    EDITORIAL_LINK_CLASS,
                    "inline-flex min-h-11 items-center gap-1.5 text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em",
                  )}
                >
                  <Pencil className="size-3" aria-hidden="true" />
                  {tEdit("editJournal")}
                </Link>
              ) : null}
            </div>
          ) : null}

          <h1 className={cn(editorialHeadlineClass("page"), "w-full")}>
            {journal.title}
          </h1>

          {journal.seo_description?.trim() ? (
            <p className={cn(EDITORIAL_STANDFIRST_CLASS, "max-w-3xl")}>
              {journal.seo_description.trim()}
            </p>
          ) : null}

          <div className="mt-2 flex flex-col gap-4 border-t border-border pt-5 tablet:flex-row tablet:items-center tablet:justify-between">
            {/* Writer byline */}
            <div className="flex min-w-0 items-center gap-3">
              <Link
                href={artistPath(username)}
                className="group flex min-h-11 min-w-0 items-center gap-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em"
              >
                <span className="relative size-10 shrink-0 overflow-hidden rounded-full bg-fg">
                  {authorAvatar ? (
                    <NextImage
                      src={authorAvatar}
                      alt=""
                      fill
                      sizes="40px"
                      className="object-cover"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="flex size-full items-center justify-center text-xs text-text-muted"
                    >
                      {authorName.charAt(0).toUpperCase()}
                    </span>
                  )}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium text-text underline decoration-transparent decoration-1 underline-offset-4 transition-colors group-hover:decoration-border-em">
                    {authorName}
                  </span>
                  {authorProfession ? (
                    <span className="truncate text-xs text-text-muted">
                      {authorProfession}
                    </span>
                  ) : null}
                </span>
              </Link>
            </div>

            {/* Publication dates — right-aligned on the same row as the writer byline */}
            {publishedIso && publishedFormatted ? (
              <div className="flex flex-col items-start gap-1 text-left tablet:items-end tablet:text-right">
                <p className="font-sans! text-xs! font-normal! leading-snug! tracking-wide! text-text-muted tabular-nums">
                  <span>{t("publishedLabel")} </span>
                  <time dateTime={publishedIso} className="text-text">
                    {publishedFormatted}
                  </time>
                </p>

                {showUpdated && updatedIso && updatedFormatted ? (
                  <p className="font-sans! text-xs! font-normal! leading-snug! tracking-wide! text-text-muted/80 tabular-nums">
                    <span>{t("updatedLabel")} </span>
                    <time dateTime={updatedIso}>{updatedFormatted}</time>
                  </p>
                ) : null}
              </div>
            ) : null}
          </div>
        </header>

        {journal.cover_image ? (
          <figure className="mt-10 tablet:mt-14">
            <div className="relative aspect-[16/9] w-full overflow-hidden bg-fg">
              <NextImage
                src={journal.cover_image}
                alt={journal.title}
                fill
                priority
                sizes="(min-width: 1280px) 1152px, 100vw"
                className="object-cover"
              />
            </div>
          </figure>
        ) : null}

        <div className="mt-12 w-full tablet:mt-16">
          <JournalContent content={journal.content} />
        </div>
      </article>

      <ArtistNeighboursNav
        kind="journals"
        username={username}
        prev={journal.prev}
        next={journal.next}
        labels={{
          nav: t("neighboursNav"),
          previous: t("previous"),
          next: t("next"),
          previousShort: t("previousShort"),
          nextShort: t("nextShort"),
        }}
      />

      <Artist.Footer contactSubject={contactSubject} />
    </Artist.Container>
  );
}
