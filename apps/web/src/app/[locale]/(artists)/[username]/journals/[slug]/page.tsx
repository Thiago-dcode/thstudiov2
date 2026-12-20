import {
  artistJournalPath,
  artistListPath,
  artistPath,
} from "@repo/common-lib/utils/artist-path";
import { tiptapToPlainText } from "@repo/common-lib/utils/tiptap";
import { normalizeUsername } from "@repo/common-lib/utils/username";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArtistNeighboursNav } from "@/app/[locale]/(artists)/__components/artist-neighbours-nav";
import Artist from "@/app/[locale]/(artists)/__components/artist-page.component";
import { getContactSubject } from "@/app/[locale]/(artists)/__components/contact-subject";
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
import { JournalArticle } from "@/modules/journals/components/journal-article";
import { toIsoDate } from "@/modules/journals/journal.utils";
import { getPublicUserJournal } from "@/modules/user-journals/get-public-user-journal";
import { getArtistProfile } from "@/modules/users/get-artist-share-ready";

type Props = {
  params: Promise<{ locale: string; username: string; slug: string }>;
  searchParams: Promise<PageSearchParams>;
};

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

      <JournalArticle
        journal={journal}
        locale={locale}
        author={{
          name: authorName,
          profession: authorProfession,
          avatar: authorAvatar,
          href: artistPath(username),
        }}
        canEdit={canEdit}
        editHref={`/atelier/journal/edit/${journal.slug}`}
        labels={{
          published: t("publishedLabel"),
          updated: t("updatedLabel"),
          edit: tEdit("editJournal"),
        }}
      />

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
