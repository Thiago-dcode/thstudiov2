import { artistPath } from "@repo/common-lib/utils/artist-path";
import { normalizeUsername } from "@repo/common-lib/utils/username";
import {
  EditorialLabel,
  EditorialRule,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { Globe, Mail, MapPin, Phone } from "lucide-react";
import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import fallbackBanner from "@/assets/images/fallback-banner.jpg";
import {
  FacebookIcon,
  InstagramIcon,
  YoutubeIcon,
} from "@/lib/components/social-icons";
import {
  isMissingResponse,
  type PageSearchParams,
  resolveUsername,
} from "@/lib/seo/core";
import {
  artistDisplayName,
  buildProfileJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { buildStaticPageMetadata } from "@/lib/seo/static-metadata";
import userServiceService from "@/modules/user-services/user-service.service";
import { getArtistProfileResponse } from "@/modules/users/get-artist-share-ready";
import { ArtistContactDialog } from "../__components/artist-contact.dialog";
import { ArtistSections } from "../__components/artist-sections";
import { ArtistSectionsSkeleton } from "../__components/artist-sections-skeleton";

type Props = {
  params: Promise<{ locale: string; username: string }>;
  searchParams: Promise<PageSearchParams>;
};

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, username: rawUsername } = await params;
  await resolveUsername(locale, rawUsername, "", searchParams);
  const username = normalizeUsername(rawUsername);
  const [response, t] = await Promise.all([
    getArtistProfileResponse(username),
    getTranslations("artists.profile"),
  ]);
  const profile = response.data;

  // A real 404 for an unknown artist: metadata resolves before the first byte, so this still sets
  // the status even though the page itself sits under the streaming root `loading.tsx`.
  if (isMissingResponse(response)) notFound();
  if (!profile) return { robots: { index: false, follow: false } };

  const path = artistPath(profile.username);

  // A profile still missing work, name or profession must not read as a finished artist
  // page: a messenger caches whatever it fetched the first time, so pasting the link would keep
  // showing a polished card for an unfinished profile. Brand card + neutral copy + noindex until
  // the artist completes it (same gate as the sitemap — see `is_share_ready`).
  if (!profile.is_share_ready) {
    return buildStaticPageMetadata({
      path,
      title: `@${profile.username}`,
      description: t("metaIncomplete"),
      locale,
      noindex: true,
    });
  }

  const name = artistDisplayName(profile);
  // Share-ready guarantees name and profession; locality is optional.
  const profession = profile.profession?.trim() ?? "";
  const location =
    profile.address?.city?.trim() || profile.address?.state?.trim() || "";
  const summary = location
    ? t("summaryProfessionLocation", { name, profession, location })
    : t("summaryProfession", { name, profession });

  // The AI-generated copy is already resolved to this locale by the API (falling back to the EN
  // row). It is only ever a replacement, never a gap: when generation has not run — or its output
  // was rejected — these hand-built strings still carry the page. The fallback title leads with the
  // name (what people type) and includes the locality when set (what local searches match on).
  return buildStaticPageMetadata({
    path,
    title:
      profile.seo_title?.trim() ||
      (location
        ? t("metaTitleLocation", { name, profession, location })
        : t("metaTitleProfession", { name, profession })),
    description:
      profile.seo_description?.trim() ||
      profile.short_biography?.trim() ||
      summary,
    locale,
    image: profile.banner || profile.avatar,
    ogType: "profile",
    profile: {
      firstName: profile.name ?? undefined,
      lastName: profile.surname ?? undefined,
      username: profile.username,
    },
  });
}

const ArtistHomePage = async ({ params, searchParams }: Props) => {
  const { locale, username: rawUsername } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, rawUsername, "", searchParams);
  const username = normalizeUsername(rawUsername);
  const [{ data: profile }, { data: services }, t] = await Promise.all([
    getArtistProfileResponse(username),
    userServiceService.getAllByUsername(username, {
      blocked: false,
      is_active: true,
    }),
    getTranslations("artists.profile"),
  ]);

  if (!profile) {
    notFound();
  }

  const fullName = [profile.name, profile.surname].filter(Boolean).join(" ");
  const heading = fullName || `@${profile.username}`;
  // Structured data only for profiles we let search engines and answer engines treat as real artist
  // entities — an incomplete profile is noindexed, so publishing its contact facts buys nothing.
  const jsonLd = profile.is_share_ready
    ? buildProfileJsonLd(profile, services ?? [], locale)
    : null;

  const profession = profile.profession?.trim();

  return (
    <div className="min-h-screen w-full animate-in fade-in duration-1000">
      {jsonLd && <JsonLd data={jsonLd} />}

      {/* Hero Banner — full-bleed up to desktop */}
      <section className="relative w-full" aria-label={t("bannerRegion")}>
        <div className="relative h-[22vh] w-full phone-lg:h-[30vh] tablet:h-[38vh] laptop:h-[42vh] desktop:h-[46vh]">
          <Image
            alt={t("bannerAlt", { name: heading })}
            src={profile.banner || fallbackBanner}
            fill
            className="object-cover"
            sizes="100vw"
            priority
          />
          <div className="absolute inset-0 bg-linear-to-t from-bg via-bg/20 to-transparent" />
          <div className="absolute inset-0 bg-linear-to-b from-black/20 via-transparent to-transparent" />
        </div>

        {/* Avatar — anchored at banner bottom */}
        <div className="absolute bottom-0 left-1/2 z-10 -translate-x-1/2 translate-y-1/2">
          <div className="relative size-24 overflow-hidden bg-fg shadow-2xl ring-4 ring-bg phone-lg:size-32 phone-lg:ring-[5px] tablet:size-36 laptop:size-40 rounded-full!">
            {profile.avatar ? (
              <Image
                src={profile.avatar}
                alt={t("avatarAlt", { name: heading })}
                fill
                className="object-cover"
                sizes="160px"
              />
            ) : (
              <div className="flex size-full items-center justify-center">
                <span className="font-serif text-5xl  text-text-muted/50">
                  {profile.username?.charAt(0)?.toUpperCase() || "?"}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Profile identity */}
      <section className="mx-auto flex w-full max-w-3xl flex-col items-center gap-5 px-5 pt-20 pb-8 text-center phone-lg:gap-7 phone-lg:pt-24 phone-lg:pb-10 tablet:pt-28">
        {/* Editorial order: metadata label (profession), the name large, then quiet details. */}
        <div className="flex w-full min-w-0 flex-col items-center gap-3 phone-lg:gap-5">
          {profession && (
            <EditorialLabel className="max-w-full wrap-anywhere text-[0.625rem]! tracking-[0.2em]! phone-lg:text-xs! phone-lg:tracking-[0.24em]!">
              {profession}
            </EditorialLabel>
          )}
          <h1
            className={cn(
              "max-w-full wrap-anywhere text-balance",
              editorialHeadlineClass("page"),
              "text-3xl! phone-lg:text-4xl! tablet:text-5xl! laptop:text-6xl!",
            )}
          >
            {heading}
          </h1>
        </div>

        {profile.address?.formated_address && (
          <p className="flex max-w-full items-center gap-1.5 text-xs! text-text-muted phone-lg:text-sm!">
            <MapPin
              className="size-3 shrink-0 phone-lg:size-3.5"
              aria-hidden="true"
            />
            <span className="min-w-0 wrap-anywhere">
              {profile.address.formated_address}
            </span>
          </p>
        )}

        {/* {profile.categories.length > 0 && (
          <ul
            className={`flex flex-wrap justify-center gap-x-2 gap-y-1 ${EDITORIAL_LABEL_CLASS}`}
          >
            {profile.categories.map((cat, i) => (
              <li key={cat.id} className="flex items-center gap-2">
                {i > 0 ? (
                  <span aria-hidden="true" className="text-text-muted/60">
                    /
                  </span>
                ) : null}
                {cat.name}
              </li>
            ))}
          </ul>
        )} */}

        {/* Email sits with the other contact icons. About lives in artist navigation. */}
        <nav
          aria-label={t("connect")}
          className="-my-2 flex flex-wrap items-center justify-center gap-1 phone-lg:my-0 phone-lg:pt-1"
        >
          <ArtistContactDialog surface="profile">
            <button
              type="button"
              aria-label={t("emailLabel", { name: heading })}
              className="inline-flex size-11 cursor-pointer items-center justify-center text-text-muted transition-colors duration-300 hover:text-text"
            >
              <Mail className="size-4" aria-hidden="true" />
            </button>
          </ArtistContactDialog>
          {profile.phone_number && (
            <a
              href={`tel:${profile.phone_number}`}
              aria-label={t("phoneLabel", { name: heading })}
              className="inline-flex size-11 items-center justify-center text-text-muted transition-colors duration-300 hover:text-text"
            >
              <Phone className="size-4" aria-hidden="true" />
            </a>
          )}
          {/* Artist-supplied outbound links are user-generated content: `nofollow ugc` so a
              directory of artist profiles doesn't become a link farm, and so a spam profile
              can't pass A11STUDIO's authority to an arbitrary site. `Person.sameAs` in the
              JSON-LD still carries the raw URLs — that's entity identity, not a link vote. */}
          {profile.instagram_link && (
            <a
              href={profile.instagram_link}
              target="_blank"
              rel="noreferrer noopener nofollow ugc"
              aria-label={t("instagramLabel", { name: heading })}
              className="inline-flex size-11 items-center justify-center text-text-muted transition-colors duration-300 hover:text-text"
            >
              <InstagramIcon className="size-4" />
            </a>
          )}
          {profile.facebook_link && (
            <a
              href={profile.facebook_link}
              target="_blank"
              rel="noreferrer noopener nofollow ugc"
              aria-label={t("facebookLabel", { name: heading })}
              className="inline-flex size-11 items-center justify-center text-text-muted transition-colors duration-300 hover:text-text"
            >
              <FacebookIcon className="size-4" />
            </a>
          )}
          {profile.youtube_link && (
            <a
              href={profile.youtube_link}
              target="_blank"
              rel="noreferrer noopener nofollow ugc"
              aria-label={t("youtubeLabel", { name: heading })}
              className="inline-flex size-11 items-center justify-center text-text-muted transition-colors duration-300 hover:text-text"
            >
              <YoutubeIcon className="size-4" />
            </a>
          )}
          {profile.website_link && (
            <a
              href={profile.website_link}
              target="_blank"
              rel="noreferrer noopener nofollow ugc"
              aria-label={t("websiteLabel", { name: heading })}
              className="inline-flex size-11 items-center justify-center text-text-muted transition-colors duration-300 hover:text-text"
            >
              <Globe className="size-4" aria-hidden="true" />
            </a>
          )}
        </nav>
      </section>

      {/* Short Biography — editorial pull-quote */}
      {profile.short_biography && (
        <section
          className="mx-auto w-full max-w-(--breakpoint-desktop-lg) px-4 pb-10 phone-lg:px-6 phone-lg:pb-20 tablet:px-10 laptop:px-12"
          aria-label={t("bioRegion")}
        >
          <div className="relative flex w-full min-w-0 flex-col items-center gap-5 phone-lg:gap-6 phone-lg:pb-8">
            <EditorialRule />
            <blockquote className="mx-auto w-full max-w-2xl wrap-anywhere text-center font-serif! text-lg! italic leading-relaxed text-text-muted phone-lg:text-xl! tablet:text-2xl!">
              &ldquo;{profile.short_biography}&rdquo;
            </blockquote>
          </div>
        </section>
      )}

      {/* Highlighted Content Sections */}
      <div className="w-full pb-24 phone-lg:pt-8">
        <Suspense fallback={<ArtistSectionsSkeleton sectionStyle="tab" />}>
          <ArtistSections
            username={profile.username}
            displayName={heading}
            sectionStyle="tab"
          />
        </Suspense>
      </div>
    </div>
  );
};

export default ArtistHomePage;
