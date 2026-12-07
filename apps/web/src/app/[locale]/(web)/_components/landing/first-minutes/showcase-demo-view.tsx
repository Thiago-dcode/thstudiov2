"use client";

import type { PortfolioLayout } from "@repo/common-lib/types/layout";
import {
  EDITORIAL_LABEL_CLASS,
  EDITORIAL_STANDFIRST_CLASS,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { Gallery } from "@repo/ui/components/custom/gallery/gallery";
import {
  GalleryGrid,
  type GalleryGridMedia,
} from "@repo/ui/components/custom/gallery/gallery-grid";
import { cn } from "@repo/ui/lib/utils";
import {
  type GalleryLabels,
  GalleryProvider,
} from "@repo/ui/providers/gallery.provider";
import { Pencil } from "lucide-react";
import { type DemoLayout, useFirstMinutes } from "./first-minutes-context";
import type { PortfolioDemoPhoto } from "./portfolio-demo.data";

export type ShowcaseDemoCopy = {
  /** Accessible name of the whole demo. */
  label: string;
  title: string;
  description: string;
  /** Shown in the fake address bar. */
  address: string;
  /** "12 pieces". */
  pieces: string;
  /** "Edit portfolio": back to step 3. */
  edit: string;
  /** "Photo {number}". */
  photoLabel: string;
};

/** The demo's layout as the real portfolio layout the gallery grid renders. */
const PORTFOLIO_LAYOUT: Record<DemoLayout, PortfolioLayout> = {
  masonry: { name: "MASONRY", config: null },
  uniform: {
    name: "UNIFORM",
    config: { layout: {}, items: { show_title: false } },
  },
  columns: {
    name: "COLUMN_BASE",
    config: { layout: { columns: 4 }, items: { show_title: false } },
  },
};

/**
 * The real gallery tiles load their thumbnail as-is, and these are full-size CDN photos, so they
 * go through Next's optimizer (quality 90 is the one the app allows). Grid tiles only: never
 * hand one of these to a component that renders it with `next/image`.
 */
const resized = (url: string, width: number) =>
  `/_next/image?url=${encodeURIComponent(url)}&w=${width}&q=90`;

/**
 * Step 4: the portfolio from step 3 (same order, same layout, read from `FirstMinutesProvider`)
 * inside a quiet browser frame, drawn with the real portfolio page's header style and the real
 * gallery grid and lightbox.
 */
export function ShowcaseDemoView({
  copy,
  labels,
  photos,
}: {
  copy: ShowcaseDemoCopy;
  labels: GalleryLabels;
  photos: PortfolioDemoPhoto[];
}) {
  const { portfolio, navigation } = useFirstMinutes();
  const { order, layout } = portfolio;

  // Stable numbers per photo (not per position), so a tile keeps its key and alt when reordered.
  const numbered = new Map(
    photos.map((photo, i) => [photo.id, { photo, n: i + 1 }]),
  );
  const ordered = order.flatMap((id) => {
    const entry = numbered.get(id);
    return entry ? [entry] : [];
  });
  const altFor = (n: number) => copy.photoLabel.replace("{number}", String(n));

  const media: GalleryGridMedia[] = ordered.map(({ photo, n }) => ({
    id: n,
    // Masonry tiles run up to ~500px wide, so 1080 stays sharp on 2x screens.
    thumbnail: resized(photo.url, 1080),
    video_preview: null,
    title: undefined,
    seo_alt: altFor(n),
    aspect_ratio: photo.aspectRatio,
    media_type: "IMAGE",
  }));

  return (
    <div
      role="group"
      aria-label={copy.label}
      className="flex flex-col overflow-hidden border border-border bg-bg"
    >
      {/* A quiet browser bar: the portfolio has its own address. */}
      <div className="flex items-center gap-3 border-b border-border bg-fg px-3 py-2">
        <span aria-hidden="true" className="flex gap-1.5">
          <span className="size-2 rounded-full bg-border-em" />
          <span className="size-2 rounded-full bg-border-em" />
          <span className="size-2 rounded-full bg-border-em" />
        </span>
        {/* `w-0` (it still fills the bar via flex-1): with `truncate` alone the full URL's width
            still counts toward the step column's minimum width, and the long localised address
            pushed the whole frame past a phone screen. */}
        <span className="w-0 min-w-0 flex-1 truncate border border-border bg-bg px-2 py-1 text-[0.6875rem]! text-text-muted">
          {copy.address}
        </span>
      </div>

      <div className="flex flex-col gap-6 p-4 tablet:p-6">
        {/* The portfolio page header (Artist.Header), without its h1: the homepage has its own. */}
        <div className="flex flex-col gap-4 tablet:flex-row tablet:items-end tablet:justify-between tablet:gap-8">
          <div className="flex min-w-0 flex-col gap-3">
            <p className={cn(editorialHeadlineClass("sub"), "text-balance")}>
              {copy.title}
            </p>
            <p className={cn(EDITORIAL_STANDFIRST_CLASS, "text-pretty")}>
              {copy.description}
            </p>
          </div>
          {/* As on the real page: piece count, and the owner's edit link (here: back to step 3). */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 tablet:flex-col tablet:items-end">
            <p className={cn(EDITORIAL_LABEL_CLASS, "tabular-nums")}>
              {copy.pieces}
            </p>
            <button
              type="button"
              onClick={() => navigation.goToDemo("portfolio")}
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-xs uppercase tracking-wider text-text-muted outline-none transition-colors hover:text-text focus-visible:ring-2 focus-visible:ring-text"
            >
              <span className="inline-flex items-center gap-1.5 border-b border-border-em pb-1 transition-colors hover:border-text">
                <Pencil aria-hidden="true" className="size-3" />
                {copy.edit}
              </span>
            </button>
          </div>
        </div>

        <GalleryProvider
          labels={labels}
          items={ordered.map(({ photo, n }) => ({
            // Raw CDN URL, as on the real portfolio page: the lightbox's thumbnail strip runs it
            // through `next/image`, which rejects an already-optimized `/_next/image?…` src.
            url: photo.url,
            alt: altFor(n),
            mediaType: "IMAGE",
          }))}
        >
          {/* A glimpse, not the whole page: the real grid is cut to a fixed height and fades out,
              like the featured portfolio further down the homepage. */}
          {/* Masonry rows match step 3's board (`portfolio-demo-board.tsx`): sized from this
              frame's width (an `@container`), not the screen's, so the rows look the same.
              `!` is required: gallery-grid.css is unlayered, so it beats any normal Tailwind
              utility (those live in @layer utilities) whatever the selector's specificity.
              The cards' `transition: all` is cut to the hover lift: the step is revealed from
              `hidden`, the cqw sizes resolve once the frame has a width, and animating that
              size change made the tiles slide into place. */}
          <div className="@container relative max-h-80 overflow-hidden tablet:max-h-96 [&_.layout-masonry]:[--masonry-row:30cqw]! @lg:[&_.layout-masonry]:[--masonry-row:22cqw]! [&_.media-gallery-card]:transition-[transform,box-shadow]!">
            <GalleryGrid
              media={media}
              layout={PORTFOLIO_LAYOUT[layout]}
              priorityCount={0}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-linear-to-t from-bg to-transparent"
            />
          </div>
          <div className="hidden tablet:block">
            <Gallery />
          </div>
        </GalleryProvider>
      </div>
    </div>
  );
}
