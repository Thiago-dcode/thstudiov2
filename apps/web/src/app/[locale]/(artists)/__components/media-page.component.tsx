import type { MediaWithUser } from "@repo/common-lib/types/media";
import { artistMediaPath } from "@repo/common-lib/utils/artist-path";
import { resolveMediaPageText } from "@repo/common-lib/utils/media-page-text";
import { getLocale, getTranslations } from "next-intl/server";
import Artist, {
  type BreadcrumbEntry,
} from "@/app/[locale]/(artists)/__components/artist-page.component";
import { getContactSubject } from "@/app/[locale]/(artists)/__components/contact-subject";
import { FullscreenMedia } from "@/app/[locale]/(artists)/__components/fullscreen-media";
import { artistDisplayName, buildMediaJsonLd, JsonLd } from "@/lib/seo/json-ld";

interface MediaPageComponentProps {
  user: { username: string };
  media: MediaWithUser;
  breadcrumbs?: BreadcrumbEntry[];
  backUrl?: string;
  canEdit?: boolean;
}

export const MediaPageComponent = async ({
  user,
  media,
  breadcrumbs = [],
  backUrl,
  canEdit,
}: MediaPageComponentProps) => {
  const [t, locale] = await Promise.all([
    getTranslations("artists.media"),
    getLocale(),
  ]);
  const artistName = media.user
    ? artistDisplayName(media.user)
    : `@${user.username}`;
  // The artist's own words win; when they wrote none, the AI copy (in the page language) is the
  // heading and standfirst. Showing only the artist's text left most media pages with nine words
  // and the same "Artwork by {name}" H1, which Google refused to index. A media with no text at all
  // keeps the fallback heading and is `noindex, follow` (the API decides, with the same rule).
  const text = resolveMediaPageText(media);
  const title = text.title ?? t("titleFallback", { name: artistName });
  const description = text.description ?? "";
  const place = media.location?.formatted?.trim() || undefined;
  const contactSubject = await getContactSubject("media", title);

  const allBreadcrumbs: BreadcrumbEntry[] = [
    ...breadcrumbs,
    {
      // The real route is /{username}/media/{id} — the username-less form 404s. Harmless
      // today because `isActive` renders it as a span, but it is the href the moment that changes.
      url: artistMediaPath(user.username, media.public_id),
      title,
      isActive: true,
    },
  ];

  return (
    <Artist.Container>
      <JsonLd
        data={buildMediaJsonLd(media, locale, {
          username: user.username,
          fallbackName: title,
          // The visible trail's links may carry UI state (`?ci=` reopens the lightbox); the
          // structured trail names the page itself.
          trail: breadcrumbs.map((b) => ({
            name: b.title,
            path: b.url.split("?")[0],
          })),
        })}
      />
      <Artist.Breadcrumbs
        username={user.username}
        items={allBreadcrumbs}
        backUrl={backUrl}
      />
      <Artist.Header
        resource={{ title, description, location: place }}
        edit={
          canEdit
            ? {
                link: `/atelier/library?m=${media.public_id}`,
                name: t("editAria"),
              }
            : undefined
        }
      />

      <FullscreenMedia
        url={media.url}
        alt={
          media.seo_alt || media.title || t("altFallback", { name: artistName })
        }
        title={media.title || undefined}
        aspectRatio={media.aspect_ratio}
        mediaType={media.media_type}
        // The video poster: shown while the first frame loads, and the only thing a browser
        // that refuses to autoplay ever paints.
        thumbnail={media.thumbnail}
      />
      <Artist.Footer contactSubject={contactSubject} />
    </Artist.Container>
  );
};
