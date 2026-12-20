"use client";

import type { JournalListItem } from "@repo/common-lib/types/journal";
import { editorialHeadlineClass } from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import NextImage from "next/image";
import { useState } from "react";
import { formatEditorialDate } from "../journal.utils";
import { JournalAvatar } from "./journal-avatar";

const DEFAULT_SIZES = "(min-width: 1024px) 220px, 40vw";

export type JournalCardProps = {
  journal: JournalListItem;
  locale: string;
  /** Heading level for the entry title: `h2` directly under a page `h1`, `h3` under a section `h2`. */
  headingAs?: "h2" | "h3";
  /** Byline name. Defaults to `@username`. */
  authorLabel?: string;
  /** Marks an above-the-fold cover image as LCP priority. */
  priority?: boolean;
  sizes?: string;
  className?: string;
};

/**
 * Journal entry card for artist profiles and the official index. Text on the left (title,
 * excerpt (the SEO description or a plain-text slice of the body), avatar + name + date), an optional cover on the right. The card has a
 * fixed height, so entries with and without a cover occupy exactly the same space; a cover that
 * fails to load falls back to the text-only card at that same size. Zero radius, no shadow.
 */
export function JournalCard({
  journal,
  locale,
  headingAs: Heading = "h3",
  authorLabel,
  priority = false,
  sizes = DEFAULT_SIZES,
  className,
}: JournalCardProps) {
  const date = formatEditorialDate(
    journal.published_at ?? journal.created_at,
    locale,
  );
  const coverSrc = journal.cover_image?.trim() || null;
  // Keyed by src so a new cover gets another chance; a broken one falls back to the text layout.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const hasCover = Boolean(coverSrc) && failedSrc !== coverSrc;
  // Optional chaining on purpose: stale cached list payloads may predate `excerpt`.
  const excerpt = journal.excerpt?.trim();
  const { author } = journal;
  const authorName =
    [author?.name, author?.surname].filter(Boolean).join(" ") ||
    author?.username ||
    "";
  const byName = authorLabel ?? (author ? `@${author.username}` : "");

  return (
    <article
      className={cn(
        "group flex h-44 w-full overflow-hidden border border-border bg-fg transition-colors duration-300 hover:border-border-em tablet:h-48",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-2 p-4 tablet:p-5">
        <Heading
          className={cn(
            editorialHeadlineClass("sub"),
            "m-0! line-clamp-2 text-base! leading-[1.25]! transition-colors duration-300 group-hover:text-text-muted tablet:text-lg!",
          )}
        >
          {journal.title}
        </Heading>

        {excerpt ? (
          <p className="m-0! line-clamp-2 text-sm! leading-relaxed! text-text-muted">
            {excerpt}
          </p>
        ) : null}

        {author || date ? (
          <div className="mt-auto flex min-w-0 items-center gap-2">
            {author ? (
              <JournalAvatar src={author.avatar} name={authorName} size="sm" />
            ) : null}
            <p className="m-0! flex min-w-0 items-baseline gap-1.5 text-xs! leading-none! text-text-muted">
              {byName ? (
                <span className="truncate font-medium text-text">{byName}</span>
              ) : null}
              {byName && date ? (
                <span aria-hidden="true" className="text-text-muted/60">
                  ·
                </span>
              ) : null}
              {date ? (
                <time dateTime={date.iso} className="shrink-0">
                  {date.label}
                </time>
              ) : null}
            </p>
          </div>
        ) : null}
      </div>

      {hasCover ? (
        <div className="relative w-2/5 shrink-0 overflow-hidden bg-fg-1">
          <NextImage
            src={coverSrc!}
            alt={journal.title}
            fill
            priority={priority}
            sizes={sizes}
            onError={() => setFailedSrc(coverSrc)}
            // The error can fire before hydration; catch an image that already failed.
            ref={(img) => {
              if (img?.complete && img.naturalWidth === 0)
                setFailedSrc(coverSrc);
            }}
            className="object-cover transition-transform duration-700 ease-out motion-safe:group-hover:scale-[1.02]"
          />
        </div>
      ) : null}
    </article>
  );
}
