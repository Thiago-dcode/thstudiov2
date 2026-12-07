import {
  artistCollectionMediaPath,
  artistCollectionPath,
  artistListPath,
} from "@repo/common-lib/utils/artist-path";
import { readUniformLayoutConfig } from "@repo/common-lib/utils/layout";
import { Gallery } from "@repo/ui/components/custom/gallery/gallery";
import { GalleryGrid } from "@repo/ui/components/custom/gallery/gallery-grid";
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
  buildCollectionJsonLd,
  JsonLd,
} from "@/lib/seo/json-ld";
import { userSession } from "@/modules/auth/server-actions/user-session.action";
import userCollectionService from "@/modules/user-collections/user-collection.service";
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
  await resolveUsername(locale, username, `/collections/${slug}`, searchParams);
  const response = await userCollectionService.getSeoMetadata(
    username,
    slug,
    urlLocaleToLanguageCode(locale),
  );
  // Resolved before the first byte, so a missing or blocked collection is a real 404.
  if (isMissingResponse(response)) notFound();
  const { data } = response;
  if (!data) return { robots: { index: false, follow: false } };

  return buildSeoMetadata(data, locale, { title: slug });
}

export default async function Page({ params, searchParams }: Props) {
  const { locale, username, slug } = await params;
  // Repeated from `generateMetadata` on purpose: see `resolveUsername`.
  await resolveUsername(locale, username, `/collections/${slug}`, searchParams);

  const [t, tEdit, response, userAuth, profile, seo] = await Promise.all([
    getTranslations("artists.collections"),
    getTranslations("artists.editAria"),
    userCollectionService.getByUsernameWithNeighbours(
      username,
      slug,
      urlLocaleToLanguageCode(locale),
    ),
    userSession(),
    getArtistProfile(username),
    userCollectionService.getSeoMetadata(
      username,
      slug,
      urlLocaleToLanguageCode(locale),
    ),
  ]);

  const collection = response.data;
  if (!collection || collection.blocked_at) {
    notFound();
  }

  const canEdit = userAuth?.id === collection.user_id;
  // A deactivated collection is hidden from visitors; its owner can still preview it.
  if (!collection.is_active && !canEdit) {
    notFound();
  }
  const artist = {
    username,
    name: profile ? artistDisplayName(profile) : `@${username}`,
  };

  const qp = await searchParams;

  let defaultCurrentItem: number | undefined;

  if (qp?.ci) {
    const splitted = qp.ci.split("_");
    if (splitted.length === 2) {
      const validTypes = ["m"];
      const itemType = splitted[0];

      if (validTypes.find((vt) => vt === itemType)) {
        if (itemType === "m") {
          const public_id = splitted[1];
          const index = collection.media?.findIndex(
            (m) => m.public_id === public_id,
          );
          if (index !== undefined && index !== -1) {
            defaultCurrentItem = index;
          }
        }
      }
    }
  }

  const contactSubject = await getContactSubject(
    "collection",
    collection.title,
  );

  return (
    <Artist.Container>
      <JsonLd
        data={buildCollectionJsonLd(
          collection,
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
            url: artistListPath(username, "collections"),
            title: t("pageTitle"),
            isActive: false,
          },
          {
            url: artistCollectionPath(username, slug),
            title: collection.title,
            isActive: true,
          },
        ]}
      />

      <Artist.Header
        resource={{
          title: collection.title,
          richDescription: collection.description || undefined,
          items: collection.media?.length ?? 0,
        }}
        edit={
          canEdit
            ? {
                link: `/atelier/collections/edit/${collection.slug}`,
                name: tEdit("editCollection"),
              }
            : undefined
        }
      />

      <section className="relative">
        {collection.media && collection.media.length > 0 ? (
          <TrackedGalleryProvider
            username={username}
            labels={await getGalleryLabels()}
            defaultCurrentItem={defaultCurrentItem}
            items={collection.media.map((m) => ({
              title: m.title,
              description: m.seo_description ?? undefined,
              // `url` is nullable while a media is still processing; the gallery already
              // renders a placeholder for a missing one, so normalise null to undefined
              // rather than dropping the item and shifting every index.
              url: m.url ?? undefined,
              alt: m.seo_alt ?? m.title ?? undefined,
              // The lightbox needs both to play a video: the type to pick <video> over
              // <img>, and the poster for the frame shown before playback starts.
              mediaType: m.media_type,
              poster: m.thumbnail,
              // Root-relative and locale-prefixed: an absolute `${config.app_url}/…` href always
              // pointed at the English URL, and the `?cb=1` cache-buster minted a second crawlable
              // URL for every media page. `shared` stays absolute — it is pasted into messengers.
              href: `${localePrefix(locale)}${artistCollectionMediaPath(username, slug, m.public_id)}`,
              shared: `${config.app_url}${localePrefix(locale)}${artistCollectionMediaPath(username, slug, m.public_id)}`,
            }))}
          >
            <GalleryGrid
              media={collection.media}
              layout={{
                name: "UNIFORM",
                config: readUniformLayoutConfig(null),
              }}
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
        kind="collections"
        username={username}
        prev={collection.prev}
        next={collection.next}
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
