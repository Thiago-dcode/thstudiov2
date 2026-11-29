"use client";

import type { PortfolioLayout } from "@repo/common-lib/types/layout";
import {
  aspectRatioToBucket,
  aspectRatioToCss,
} from "@repo/common-lib/utils/aspect-ratio";
import { useGallery } from "@repo/ui/providers/gallery.provider";
import type { CSSProperties } from "react";
import type { GalleryGridMedia } from "./gallery-grid";
import { GalleryItemTitle } from "./gallery-item-title";
import {
  getGalleryImageClassName,
  isSingleColumnLayout,
  normalizeGalleryLayout,
  showsItemTitles,
  usesAspectRatioBuckets,
} from "./gallery-layout";
import { MediaGalleryCardContent } from "./media-gallery-card-content";

export function MediaGalleryCard({
  media,
  index,
  priority,
  layout,
}: {
  media: GalleryGridMedia;
  index: number;
  /** Skip lazy loading and preload the thumbnail (an LCP candidate). */
  priority: boolean;
  layout?: PortfolioLayout;
}) {
  const { items, labels, setCurrentItem } = useGallery();
  const resolvedLayout = normalizeGalleryLayout(layout);
  const mediaClassName = getGalleryImageClassName(resolvedLayout);
  // A single-column COLUMN_BASE reads like a stacked list: size the cell off
  // the media's own ratio instead of the layout's default square crop.
  const singleColumn = isSingleColumnLayout(resolvedLayout);
  const title = showsItemTitles(resolvedLayout) ? (media.title ?? "") : null;
  const href = items[index]?.href;

  const className =
    "cursor-pointer media-gallery-card group relative block w-full overflow-hidden transition-all duration-500 ease-out hover:ring-1 hover:ring-text/20";
  const masonry = resolvedLayout.name === "MASONRY";
  const style = masonry
    ? // Masonry rows are justified: gallery-grid.css sizes each tile from this ratio.
      ({ "--media-ratio": aspectRatioToCss(media.aspect_ratio) } as CSSProperties)
    : singleColumn
    ? ({
        // With a caption the ratio belongs to the media frame, not the whole card; gallery-grid.css
        // applies it there from --media-ratio (an inline aspect-ratio here would win over it).
        aspectRatio: title !== null ? undefined : aspectRatioToCss(media.aspect_ratio),
        // Read by gallery-grid.css to size the cell from the ratio alone, never from the
        // media's pixels (see `[data-single-column]` there).
        "--media-ratio": aspectRatioToCss(media.aspect_ratio),
      } as CSSProperties)
    : undefined;
  const dataRatio = usesAspectRatioBuckets(resolvedLayout)
    ? aspectRatioToBucket(media.aspect_ratio)
    : undefined;

  const content = (
    <>
      {title !== null ? <GalleryItemTitle title={title} /> : null}
      <MediaGalleryCardContent
        media={media}
        priority={priority}
        mediaClassName={mediaClassName}
      />
    </>
  );

  // Progressive enhancement. These tiles were `<button onClick>`, so the media detail pages —
  // which carry the richest structured data in the app — had no crawlable inbound link anywhere:
  // the only route in was a JS lightbox. Rendering a real anchor gives crawlers and no-JS users
  // the href while `preventDefault` keeps the lightbox for everyone else. Falls back to a button
  // where the gallery has no per-item href (e.g. the landing page's featured portfolio).
  if (!href) {
    return (
      <button
        type="button"
        onClick={() => setCurrentItem(index)}
        className={className}
        style={style}
        data-single-column={singleColumn || undefined}
        data-show-title={title !== null || undefined}
        data-ratio={dataRatio}
      >
        {content}
      </button>
    );
  }

  return (
    <a
      href={href}
      aria-label={labels.openAria}
      onClick={(e) => {
        // Let modified clicks (new tab/window) and non-primary buttons behave like a normal link.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) {
          return;
        }
        e.preventDefault();
        setCurrentItem(index);
      }}
      className={className}
      style={style}
      data-single-column={singleColumn || undefined}
      data-show-title={title !== null || undefined}
      data-ratio={dataRatio}
    >
      {content}
    </a>
  );
}
