import {
  EDITORIAL_LABEL_CLASS,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Link } from "@/i18n/navigation";
import { primaryJournalPath } from "@/modules/journals/journal.paths";

type Neighbour = {
  slug: string;
  title: string;
  primary_category_slug?: string | null;
};

type Props = {
  prev: Neighbour | null;
  next: Neighbour | null;
  labels: {
    nav: string;
    previous: string;
    next: string;
    previousShort: string;
    nextShort: string;
  };
};

const LINK_CLASS =
  "group flex min-h-11 min-w-0 flex-1 basis-0 flex-col gap-3 py-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em";

const LABEL_CLASS = cn(
  EDITORIAL_LABEL_CLASS,
  "inline-flex items-center gap-2 transition-colors group-hover:text-text",
  "tracking-[0.12em]! tablet:tracking-[0.24em]!",
);

const PLACEHOLDER = (
  <span aria-hidden="true" className="min-w-0 flex-1 basis-0" />
);

const TITLE_CLASS = cn(
  editorialHeadlineClass("sub"),
  "text-base! tablet:text-xl! block max-w-full truncate pb-1",
  "underline decoration-transparent decoration-1 underline-offset-2 transition-colors group-hover:decoration-border-em",
);

/**
 * Quiet two-column hairline prev/next navigation closing an official platform journal entry.
 * Mirrors `ArtistNeighboursNav`; each side links to the neighbour's primary URL. Renders nothing when
 * both sides are absent. A neighbour without a primary category is shown as a placeholder.
 */
export function OfficialJournalNeighbours({ prev, next, labels }: Props) {
  const prevHref = prev ? primaryJournalPath(prev) : null;
  const nextHref = next ? primaryJournalPath(next) : null;
  if (!prev || !prevHref) prev = null;
  if (!next || !nextHref) next = null;
  if (!prev && !next) return null;

  return (
    <nav
      aria-label={labels.nav}
      className="mt-16 flex gap-4 border-t border-border pt-8 tablet:mt-24 tablet:gap-10 laptop:pt-10"
    >
      {prev && prevHref ? (
        <Link href={prevHref} className={LINK_CLASS}>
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
      {next && nextHref ? (
        <Link
          href={nextHref}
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
