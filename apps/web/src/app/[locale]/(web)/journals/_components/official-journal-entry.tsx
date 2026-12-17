import type { JournalListItem } from "@repo/common-lib/types/journal";
import {
  EDITORIAL_LABEL_CLASS,
  EDITORIAL_STANDFIRST_CLASS,
  EditorialLabel,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import NextImage from "next/image";
import { Link } from "@/i18n/navigation";
import { artistDisplayName } from "@/lib/seo/json-ld";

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

/**
 * Position in the editorial sequence:
 * - `lead`: the opening story, large image and section-size headline, centred.
 * - `feature`: the next two stories, side by side, with an excerpt.
 * - `standard`: the quieter entries that follow.
 */
export type OfficialJournalEntryVariant = "lead" | "feature" | "standard";

const IMAGE_CLASS: Record<OfficialJournalEntryVariant, string> = {
  lead: "aspect-[16/9]",
  feature: "aspect-[4/3]",
  standard: "aspect-[3/2]",
};

const IMAGE_SIZES: Record<OfficialJournalEntryVariant, string> = {
  lead: "(min-width: 1280px) 1152px, 100vw",
  feature: "(min-width: 768px) 50vw, 100vw",
  standard: "(min-width: 1280px) 360px, (min-width: 768px) 33vw, 100vw",
};

export type OfficialJournalEntryProps = {
  journal: JournalListItem;
  locale: string;
  bylineLabel: string;
  variant?: OfficialJournalEntryVariant;
  /** Marks an above-the-fold cover image as LCP priority. */
  priority?: boolean;
};

/**
 * One story in the platform journal index (`/journals`). Typographic first: image, then a
 * `DATE / CATEGORY` label, headline, optional excerpt, and quiet author byline. No card chrome,
 * badges or radius.
 */
export function OfficialJournalEntry({
  journal,
  locale,
  bylineLabel,
  variant = "standard",
  priority = false,
}: OfficialJournalEntryProps) {
  const date = formatEditorialDate(
    journal.published_at ?? journal.created_at,
    locale,
  );
  const categoryLabel = journal.categories
    .map((c) => c.name)
    .filter(Boolean)
    .slice(0, 2)
    .join(" · ");
  const authorName = artistDisplayName(journal.author);
  const coverImage = journal.cover_image?.trim() || null;
  const excerpt = journal.seo_description?.trim() || null;
  const isLead = variant === "lead";

  return (
    <article className="flex w-full flex-col">
      <Link
        href={`/journals/${encodeURIComponent(journal.slug)}`}
        className={cn(
          "group flex flex-col focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-border-em",
          isLead ? "items-center gap-8 text-center tablet:gap-10" : "gap-5",
        )}
      >
        {coverImage ? (
          <div
            className={cn(
              "relative w-full overflow-hidden bg-fg",
              IMAGE_CLASS[variant],
            )}
          >
            <NextImage
              src={coverImage}
              alt={journal.title}
              fill
              priority={priority}
              sizes={IMAGE_SIZES[variant]}
              className="object-cover transition-transform duration-700 ease-out motion-safe:group-hover:scale-[1.02]"
            />
          </div>
        ) : null}

        <div
          className={cn(
            "flex flex-col",
            isLead ? "max-w-3xl items-center gap-5" : "gap-3",
          )}
        >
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

          <h2
            className={cn(
              editorialHeadlineClass(isLead ? "section" : "sub"),
              "transition-colors duration-300 group-hover:text-text-muted",
              variant === "standard" && "text-xl! tablet:text-2xl!",
            )}
          >
            {journal.title}
          </h2>

          {excerpt && isLead ? (
            <p className={EDITORIAL_STANDFIRST_CLASS}>{excerpt}</p>
          ) : null}
          {excerpt && variant === "feature" ? (
            <p className="line-clamp-3 max-w-[38rem] text-base! leading-[1.75]! text-text-muted">
              {excerpt}
            </p>
          ) : null}

          <p className={EDITORIAL_LABEL_CLASS}>
            <span>{bylineLabel} </span>
            <span className="text-text">{authorName}</span>
          </p>
        </div>
      </Link>
    </article>
  );
}
