import { ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import {
  artistAboutPath,
  artistPath,
} from "@repo/common-lib/utils/artist-path";
import { htmlToText } from "@repo/common-lib/utils/rich-text";
import { sanitizeRichText } from "@repo/common-lib/utils/sanitize-html";
import { normalizeUsername } from "@repo/common-lib/utils/username";
import {
  EditorialLabel,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { ArrowRight, Pencil } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArtistContactDialog } from "@/app/[locale]/(artists)/__components/artist-contact.dialog";
import { ArtistContactTrigger } from "@/app/[locale]/(artists)/__components/artist-contact-trigger";
import Artist from "@/app/[locale]/(artists)/__components/artist-page.component";
import { getContactSubject } from "@/app/[locale]/(artists)/__components/contact-subject";
import { Link } from "@/i18n/navigation";
import { RichText } from "@/lib/components/rich-text/rich-text";
import {
  isMissingResponse,
  type PageSearchParams,
  resolveUsername,
} from "@/lib/seo/core";
import {
  artistDisplayName,
  buildArtistAboutJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { buildStaticPageMetadata } from "@/lib/seo/static-metadata";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import userAboutPageService from "@/modules/user-about-page/user-about-page.service";
import { getArtistProfileResponse } from "@/modules/users/get-artist-share-ready";

type Props = {
  params: Promise<{ locale: string; username: string }>;
  searchParams: Promise<PageSearchParams>;
};

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, username: rawUsername } = await params;
  await resolveUsername(locale, rawUsername, "/about", searchParams);
  const username = normalizeUsername(rawUsername);
  const [response, { data: aboutPage }, t] = await Promise.all([
    getArtistProfileResponse(username),
    userAboutPageService.getByUsername(username),
    getTranslations("artists.about"),
  ]);
  const profile = response.data;

  if (isMissingResponse(response)) notFound();
  if (!profile) return { robots: { index: false, follow: false } };

  const name = artistDisplayName(profile);
  const aboutTitle = aboutPage?.title?.trim();
  // The artist's own heading ("Who I'm?") says nothing about who they are on its own, so it is always
  // paired with their name.
  const title = aboutTitle
    ? t("metaTitleNamed", { title: aboutTitle, name })
    : t("metaTitleDefault", { name });

  // Self-canonical. It used to canonicalize to the profile, but this page is not a duplicate of it
  // (long-form story + portrait), and Google ignores a canonical between non-equivalent pages — it
  // only sent a conflicting signal and hid the long-form bio answer engines are most likely to quote.
  // No story yet (or an incomplete profile) → a thin page: kept out of the index, not 404'd, so the
  // owner can still reach it.
  return buildStaticPageMetadata({
    path: artistAboutPath(profile.username),
    title,
    description:
      (aboutPage?.description
        ? htmlToText(aboutPage.description, ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS)
        : "") || t("metaDescription", { name }),
    locale,
    ogType: "profile",
    image: profile.is_share_ready ? aboutPage?.photo || profile.avatar : null,
    noindex: !profile.is_share_ready || !aboutPage,
  });
}

export default async function AboutPage({ params, searchParams }: Props) {
  const { locale, username: rawUsername } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, rawUsername, "/about", searchParams);
  const username = normalizeUsername(rawUsername);

  const [t, tEdit, { data: aboutPage }, userAuth, { data: profile }] =
    await Promise.all([
      getTranslations("artists.about"),
      getTranslations("artists.editAria"),
      userAboutPageService.getByUsername(username),
      userSession(),
      getArtistProfileResponse(username),
    ]);
  const canEdit = userAuth?.username === username;

  if (!aboutPage) {
    return (
      <Artist.Container>
        <div className="flex min-h-[60vh] items-center justify-center">
          <p className="text-sm  text-text-muted tracking-wide">
            {t("notShared")}
          </p>
        </div>
      </Artist.Container>
    );
  }

  const name = profile ? artistDisplayName(profile) : `@${username}`;
  const descriptionHtml = sanitizeRichText(
    aboutPage.description,
    ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS,
  );
  const hasDescription = Boolean(descriptionHtml);
  const contactSubject = await getContactSubject(
    "about",
    aboutPage.title || t("metaTitleDefault", { name }),
  );

  return (
    <Artist.Container className="">
      {profile?.is_share_ready && (
        <JsonLd
          data={buildArtistAboutJsonLd({ username, name }, locale, {
            name: aboutPage.title || t("metaTitleDefault", { name }),
            description: aboutPage.description,
            image: aboutPage.photo,
            crumb: t("heading"),
          })}
        />
      )}
      <Artist.Breadcrumbs
        username={username}
        items={[
          {
            url: artistAboutPath(username),
            title: t("heading"),
            isActive: true,
          },
        ]}
      />
      <div className="w-full items-start justify-center flex">
        <div className="">
          <div className="flex w-full flex-col lg:flex-row gap-12 lg:gap-20">
            {aboutPage.photo && (
              <div className="shrink-0 lg:sticky lg:top-24 lg:self-start">
                <div className="relative aspect-3/4 w-full max-w-sm lg:w-80 xl:w-96 overflow-hidden">
                  <Image
                    src={aboutPage.photo}
                    alt={t("photoAlt", { name })}
                    fill
                    className="object-cover"
                    sizes="(max-width: 1024px) 100vw, 384px"
                    priority
                  />
                </div>
              </div>
            )}

            <div className="flex flex-col justify-center gap-10 flex-1 min-w-0">
              <div className="space-y-6">
                <EditorialLabel>{t("heading")}</EditorialLabel>
                {/* Always an h1: an about page without its own title used to render none. */}
                <div className="flex items-baseline gap-4">
                  <h1 className={editorialHeadlineClass("page")}>
                    {aboutPage.title || t("metaTitleDefault", { name })}
                  </h1>
                  {canEdit && (
                    <Link
                      href="/atelier/about"
                      aria-label={tEdit("editAboutPage")}
                      className="text-text-muted hover:text-text transition-colors"
                    >
                      <Pencil className="size-4 md:size-5" />
                    </Link>
                  )}
                </div>
              </div>

              {hasDescription && (
                <div className="max-w-[38rem]">
                  <RichText
                    html={descriptionHtml}
                    allowedTags={ABOUT_PAGE_DESCRIPTION_ALLOWED_TAGS}
                    className="text-base leading-[1.8] text-text-muted md:text-lg"
                  />
                </div>
              )}

              {/* After the story, the two next steps: a message, or the work itself. */}
              <div className="flex flex-col items-start gap-1 pt-4 border-t border-border/40">
                <ArtistContactDialog
                  surface="about"
                  defaultSubject={contactSubject}
                >
                  <ArtistContactTrigger label={t("getInTouch")} />
                </ArtistContactDialog>
                <Link
                  href={artistPath(username)}
                  className="group inline-flex min-h-11 items-center gap-3 text-xs uppercase tracking-[0.24em] text-text transition-colors duration-300 hover:text-text-muted"
                >
                  <span>{t("goToProfile")}</span>
                  <ArrowRight className="size-4 transition-transform duration-300 group-hover:translate-x-0.5 motion-reduce:transition-none" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
      <Artist.Footer contactSubject={contactSubject} />
    </Artist.Container>
  );
}
