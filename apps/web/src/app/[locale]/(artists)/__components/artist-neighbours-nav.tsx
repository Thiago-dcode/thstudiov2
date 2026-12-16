import {
  artistCollectionPath,
  artistJournalPath,
  artistPortfolioPath,
  artistServicePath,
} from "@repo/common-lib/utils/artist-path";
import {
  EDITORIAL_LABEL_CLASS,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Link } from "@/i18n/navigation";

type NeighbourKind = "portfolios" | "collections" | "services" | "journals";

type Neighbour = { slug: string; title: string };

type Props = {
  kind: NeighbourKind;
  username: string;
  prev: Neighbour | null;
  next: Neighbour | null;
  /**
   * Already translated by the page. `previous`/`next` name the kind ("Previous collection") from
   * `tablet` up; the `*Short` pair ("Previous") fits a phone's half-width column. The nav's
   * `aria-label` names the kind, so screen readers keep that context either way.
   */
  labels: {
    nav: string;
    previous: string;
    next: string;
    previousShort: string;
    nextShort: string;
  };
};

/** The only way this nav builds an href: the shared artist-path helpers. */
const NEIGHBOUR_PATH: Record<
  NeighbourKind,
  (username: string, slug: string) => string
> = {
  portfolios: artistPortfolioPath,
  collections: artistCollectionPath,
  services: artistServicePath,
  journals: artistJournalPath,
};

// No muted/hover colour on the link itself: the label row carries the hover cue (a colour change,
// so it still shows with reduced motion) and the title keeps the headline's own colour.
// Two equal halves of one row at every width (`flex-1 basis-0 min-w-0`): a long title truncates
// inside its half instead of pushing the other side off-screen. A missing side is a placeholder
// half, so a lone link's hit area and focus outline cover only its own half.
const LINK_CLASS =
  "group flex min-h-11 min-w-0 flex-1 basis-0 flex-col gap-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em";

// `EDITORIAL_LABEL_CLASS` sets `text-text-muted` without `!`, so the hover variant wins. Tighter
// tracking on phones, where each half is ~130px wide at 320px.
const LABEL_CLASS = cn(
  EDITORIAL_LABEL_CLASS,
  "inline-flex items-center gap-2 transition-colors group-hover:text-text",
  "tracking-[0.12em]! tablet:tracking-[0.24em]!",
);

/** Holds the empty half when one side has no neighbour, so both halves stay equal. */
const PLACEHOLDER = (
  <span aria-hidden="true" className="min-w-0 flex-1 basis-0" />
);

// The kit's `sub` headline type (light Poppins, its leading and tracking) well down the scale: a way
// onward, quieter than the chapter titles above it. One line with an ellipsis at every width; the
// span's `title` shows the rest on hover. `truncate` clips to the padding box, so `pb-1` keeps the
// hover underline visible; with `nowrap` there is no second line that padding could reveal.
const TITLE_CLASS = cn(
  editorialHeadlineClass("sub"),
  "text-base! tablet:text-xl! block max-w-full truncate pb-1",
  "underline decoration-transparent decoration-1 underline-offset-2 transition-colors group-hover:decoration-border-em",
);

/**
 * The quiet "previous / next" pair closing a public portfolio, collection or service page.
 *
 * The neighbours come from the API, which walks the artist's public list of that kind only, so this
 * never links to a hidden item. They are the same for every visitor, which keeps the cached
 * anonymous HTML valid. With no neighbour on either side (a single public item) nothing renders.
 */
export function ArtistNeighboursNav({
  kind,
  username,
  prev,
  next,
  labels,
}: Props) {
  if (!prev && !next) return null;

  const pathFor = NEIGHBOUR_PATH[kind];

  return (
    <nav
      aria-label={labels.nav}
      className="mt-16 flex gap-4 border-t border-border pt-8 tablet:mt-24 tablet:gap-10 laptop:pt-10"
    >
      {prev ? (
        <Link href={pathFor(username, prev.slug)} className={LINK_CLASS}>
          <span className={LABEL_CLASS}>
            <ArrowLeft
              aria-hidden="true"
              className="size-3.5 shrink-0 transition-transform motion-safe:group-hover:-translate-x-1"
            />
            <span className="tablet:hidden">{labels.previousShort}</span>
            <span className="hidden tablet:inline">{labels.previous}</span>
          </span>
          <span className={TITLE_CLASS} title={prev.title}>
            {prev.title}
          </span>
        </Link>
      ) : (
        PLACEHOLDER
      )}
      {next ? (
        <Link
          href={pathFor(username, next.slug)}
          className={cn(LINK_CLASS, "items-end text-right")}
        >
          <span className={LABEL_CLASS}>
            <span className="tablet:hidden">{labels.nextShort}</span>
            <span className="hidden tablet:inline">{labels.next}</span>
            <ArrowRight
              aria-hidden="true"
              className="size-3.5 shrink-0 transition-transform motion-safe:group-hover:translate-x-1"
            />
          </span>
          <span className={TITLE_CLASS} title={next.title}>
            {next.title}
          </span>
        </Link>
      ) : (
        PLACEHOLDER
      )}
    </nav>
  );
}
