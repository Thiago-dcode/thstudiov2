import type { JournalListItem } from "@repo/common-lib/types/journal";
import {
  EditorialLabel,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import NextImage from "next/image";

const DEFAULT_SIZES =
  "(min-width: 1280px) 25vw, (min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw";

function formatEditorialDate(
  value: Date | string | null | undefined,
  locale: string,
): { iso: string; label: string } | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const label = new Intl.DateTimeFormat(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
  return { iso: date.toISOString(), label };
}

export type JournalCardProps = {
  journal: JournalListItem;
  locale: string;
  /** Heading level for the entry title: `h2` directly under a page `h1`, `h3` under a section `h2`. */
  headingAs?: "h2" | "h3";
  sizes?: string;
  className?: string;
};

/**
 * Quiet editorial journal entry card for public artist profiles and journal lists.
 * Zero border-radius, no boxed chrome, no badges/pills: hairline + image + typographic hierarchy.
 */
export function JournalCard({
  journal,
  locale,
  headingAs: Heading = "h3",
  sizes = DEFAULT_SIZES,
  className,
}: JournalCardProps) {
  const date = formatEditorialDate(
    journal.published_at ?? journal.created_at,
    locale,
  );
  const categoryLabel = journal.categories
    .map((c) => c.name)
    .filter(Boolean)
    .slice(0, 2)
    .join(" · ");
  const hasCover = Boolean(journal.cover_image?.trim());
  const excerpt = journal.seo_description?.trim();

  return (
    <article
      className={cn(
        "group flex w-full flex-col",
        !hasCover && "border-t border-border pt-4",
        className,
      )}
    >
      {hasCover ? (
        <div className="relative aspect-[3/2] w-full overflow-hidden bg-fg">
          <NextImage
            src={journal.cover_image!}
            alt={journal.title}
            fill
            sizes={sizes}
            className="object-cover transition-transform duration-700 ease-out motion-safe:group-hover:scale-[1.02]"
          />
        </div>
      ) : null}

      <div className={cn("flex flex-col gap-2", hasCover && "mt-3")}>
        {date || categoryLabel ? (
          <EditorialLabel
            qualifier={date ? categoryLabel || undefined : undefined}
          >
            {date ? (
              <time dateTime={date.iso}>{date.label}</time>
            ) : (
              categoryLabel
            )}
          </EditorialLabel>
        ) : null}

        <Heading
          className={cn(
            editorialHeadlineClass("sub"),
            "line-clamp-2 text-base! leading-[1.3]! transition-colors duration-300 group-hover:text-text-muted tablet:text-lg!",
          )}
        >
          {journal.title}
        </Heading>

        {excerpt ? (
          <p className="line-clamp-2 text-xs! leading-relaxed! text-text-muted">
            {excerpt}
          </p>
        ) : null}
      </div>
    </article>
  );
}
