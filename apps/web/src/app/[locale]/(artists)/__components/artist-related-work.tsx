import type { FullPortfolio } from "@repo/common-lib/types/portfolio";
import { artistPortfolioPath } from "@repo/common-lib/utils/artist-path";
import {
  buildPortfolioItemsFromFullPortfolio,
  extractMediaFromPortfolioItems,
} from "@repo/common-lib/utils/portfolio";
import {
  EDITORIAL_LABEL_CLASS,
  EDITORIAL_LINK_CLASS,
} from "@repo/ui/components/custom/editorial";
import { Gallery } from "@repo/ui/components/custom/gallery/gallery";
import { PortfolioGrid } from "@repo/ui/components/custom/gallery/gallery-grid";
import { GalleryProvider } from "@repo/ui/providers/gallery.provider";
import { ArrowRight } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { getGalleryLabels } from "@/lib/gallery-labels";

/**
 * A preview, not the portfolio: the first few tiles are enough to show the work, and capping them
 * keeps the service page from downloading a whole portfolio below the fold.
 */
const PREVIEW_ITEMS = 8;

/**
 * "Related work" on a service page: a short gallery from the service's linked portfolio, in that
 * portfolio's own layout, fading out at the bottom, then a link to the rest. Same idea as the
 * homepage's featured portfolio, built separately so the landing page stays untouched.
 */
export async function ArtistRelatedWork({
  username,
  portfolio,
  labels,
}: {
  username: string;
  portfolio: FullPortfolio;
  labels: { heading: string; viewAll: string };
}) {
  // Indexes only grow along the list, so a prefix keeps tiles and lightbox entries in step.
  const portfolioItems = buildPortfolioItemsFromFullPortfolio(portfolio).slice(
    0,
    PREVIEW_ITEMS,
  );
  if (!portfolioItems.length) return null;
  const mediaItems = extractMediaFromPortfolioItems(portfolioItems);

  return (
    <section
      aria-labelledby="related-work-heading"
      className="flex flex-col gap-8 border-t border-border/40 pt-8 pb-12"
    >
      <h2 id="related-work-heading" className={EDITORIAL_LABEL_CLASS}>
        {labels.heading}
      </h2>

      {/* The cap lifts while focus is inside, so tabbing never lands on a tile hidden under the
          fade (or leaves the box scrolled with its first tiles cut off). */}
      <div className="group relative max-h-[min(80svh,48rem)] overflow-hidden focus-within:max-h-none">
        <GalleryProvider
          labels={await getGalleryLabels()}
          items={mediaItems.map((m) => ({
            url: m.url ?? m.thumbnail ?? undefined,
            alt: m.seo_alt ?? m.title ?? undefined,
            mediaType: m.media_type,
            poster: m.thumbnail,
          }))}
        >
          <Gallery />
          {/* Below the fold: no tile competes with the page's own images. */}
          <PortfolioGrid
            layout={portfolio.layout}
            portfolioItems={portfolioItems}
            priorityCount={0}
          />
        </GalleryProvider>
        {/* Ends the cropped grid softly instead of on a hard cut through a row of tiles. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-linear-to-b from-transparent to-bg group-focus-within:hidden"
        />
      </div>

      <Link
        href={artistPortfolioPath(username, portfolio.slug)}
        className={`group inline-flex min-h-11 items-center gap-3 self-start ${EDITORIAL_LINK_CLASS}`}
      >
        <span>{labels.viewAll}</span>
        <ArrowRight
          aria-hidden
          className="size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
        />
      </Link>
    </section>
  );
}
