import {
  artistListPath,
  artistPortfolioMediaPath,
  artistPortfolioPath,
} from "@repo/common-lib/utils/artist-path";
import {
  buildPortfolioItemsFromFullPortfolio,
  extractMediaFromPortfolioItems,
} from "@repo/common-lib/utils/portfolio";
import { Gallery } from "@repo/ui/components/custom/gallery/gallery";
import { PortfolioGrid } from "@repo/ui/components/custom/gallery/gallery-grid";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ArtistNeighboursNav } from "@/app/[locale]/(artists)/__components/artist-neighbours-nav";
import Artist from "@/app/[locale]/(artists)/__components/artist-page.component";
import { getContactSubject } from "@/app/[locale]/(artists)/__components/contact-subject";
import { localePrefix, urlLocaleToLanguageCode } from "@/i18n/routing";
import { TrackedGalleryProvider } from "@/lib/components/tracked-gallery-provider";
import { config } from "@/lib/config";
import { getGalleryLabels } from "@/lib/gallery-labels";
import { buildSeoMetadata } from "@/lib/seo/build-metadata";
import { isMissingResponse, resolveUsername } from "@/lib/seo/core";
import {
  artistDisplayName,
  buildPortfolioJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import userPortfolioService from "@/modules/user-portfolios/user-portfolio.service";
import { getArtistProfile } from "@/modules/users/get-artist-share-ready";

type Props = {
  params: Promise<{ locale: string; username: string; slug: string }>;
  searchParams: Promise<{ ci?: string }>;
};

export async function generateMetadata({
  params,
  searchParams,
}: Props): Promise<Metadata> {
  const { locale, username, slug } = await params;
  await resolveUsername(locale, username, `/portfolios/${slug}`, searchParams);
  const response = await userPortfolioService.getSeoMetadata(
    username,
    slug,
    urlLocaleToLanguageCode(locale),
  );
  // Resolved before the first byte, so a missing or blocked portfolio is a real 404 — the page's own
  // "not found" view used to answer with a 200.
  if (isMissingResponse(response)) notFound();
  const { data } = response;
  if (!data) return { robots: { index: false, follow: false } };

  return buildSeoMetadata(data, locale, { title: slug });
}

export default async function Page({ params, searchParams }: Props) {
  const { locale, username, slug } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, username, `/portfolios/${slug}`, searchParams);

  const [t, tEdit, response, userAuth, profile, seo] = await Promise.all([
    getTranslations("artists.portfolios"),
    getTranslations("artists.editAria"),
    userPortfolioService.getByUsernameWithNeighbours(username, slug),
    userSession(),
    getArtistProfile(username),
    userPortfolioService.getSeoMetadata(
      username,
      slug,
      urlLocaleToLanguageCode(locale),
    ),
  ]);

  const portfolio = response.data;
  if (!portfolio || portfolio.blocked_at) {
    notFound();
  }

  const canEdit = userAuth?.id === portfolio.user_id;
  // A deactivated portfolio is hidden from visitors; its owner can still preview it.
  if (!portfolio.is_active && !canEdit) {
    notFound();
  }

  const portfolioItems = buildPortfolioItemsFromFullPortfolio(portfolio);
  const mediaItems = extractMediaFromPortfolioItems(portfolioItems);
  const artist = {
    username,
    name: profile ? artistDisplayName(profile) : `@${username}`,
  };
  const qp = await searchParams;

  let defaultCurrentItem: number | undefined;

  if (qp?.ci) {
    const index = mediaItems.findIndex((m) => m.public_id === qp.ci);
    if (index !== -1) {
      defaultCurrentItem = index;
    }
  }

  const contactSubject = await getContactSubject("portfolio", portfolio.title);

  return (
    <Artist.Container>
      <JsonLd
        data={buildPortfolioJsonLd(
          portfolio,
          artist,
          locale,
          t("pageTitle"),
          seo.data?.seo_description,
        )}
      />
      <Artist.Breadcrumbs
        username={username}
        items={[
          {
            url: artistListPath(username, "portfolios"),
            title: t("pageTitle"),
            isActive: false,
          },
          {
            url: artistPortfolioPath(username, slug),
            title: portfolio.title,
            isActive: true,
          },
        ]}
      />

      <Artist.Header
        resource={{
          title: portfolio.title,
          richDescription: portfolio.description || undefined,
          items: mediaItems.length,
        }}
        edit={
          canEdit
            ? {
                link: `/atelier/portfolios/edit/${portfolio.slug}`,
                name: tEdit("editPortfolio"),
              }
            : undefined
        }
      />

      <section className="relative m-auto">
        {portfolio.media.length > 0 ? (
          <TrackedGalleryProvider
            username={username}
            labels={await getGalleryLabels()}
            defaultCurrentItem={defaultCurrentItem}
            items={mediaItems.map((m) => ({
              title: m.fromCollection
                ? t("fromCollection", {
                    title: m.title ?? "",
                    collection: m.fromCollection,
                  })
                : (m.title ?? ""),
              description: m.seo_description ?? undefined,
              url: m.url ?? m.thumbnail ?? undefined,
              alt: m.seo_alt ?? m.title ?? undefined,
              // The lightbox needs both to play a video: the type to pick <video> over
              // <img>, and the poster for the frame shown before playback starts.
              mediaType: m.media_type,
              poster: m.thumbnail,
              // Root-relative and locale-prefixed: an absolute `${config.app_url}/…` href always
              // pointed at the English URL, and the `?cb=1` cache-buster minted a second crawlable
              // URL for every media page. `shared` stays absolute — it is pasted into messengers.
              href: `${localePrefix(locale)}${artistPortfolioMediaPath(username, slug, m.public_id)}`,
              shared: `${config.app_url}${localePrefix(locale)}${artistPortfolioMediaPath(username, slug, m.public_id)}`,
            }))}
          >
            <PortfolioGrid
              portfolioItems={portfolioItems}
              layout={portfolio.layout}
            />
            <div className="hidden tablet:block">
              <Gallery />
            </div>
          </TrackedGalleryProvider>
        ) : (
          <div className="flex min-h-[40vh] items-center justify-center border-t border-border font-serif text-lg italic text-text-muted">
            {t("galleryEmpty")}
          </div>
        )}
      </section>

      <ArtistNeighboursNav
        kind="portfolios"
        username={username}
        prev={portfolio.prev}
        next={portfolio.next}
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
