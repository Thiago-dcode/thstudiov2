import type { PublicFullJournal } from "@repo/common-lib/types/journal";
import {
  EDITORIAL_LABEL_CLASS,
  EDITORIAL_LINK_CLASS,
  EDITORIAL_STANDFIRST_CLASS,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { Pencil } from "lucide-react";
import NextImage from "next/image";
import { Link } from "@/i18n/navigation";
import { formatEditorialDate, utcDayKey } from "../journal.utils";
import { JournalByline } from "./journal-byline";
import { JournalContent } from "./journal-content";

type JournalArticleProps = {
  journal: Pick<
    PublicFullJournal,
    | "title"
    | "seo_description"
    | "cover_image"
    | "content"
    | "categories"
    | "published_at"
    | "created_at"
    | "updated_at"
  >;
  locale: string;
  author: {
    name: string;
    profession?: string | null;
    avatar?: string | null;
    /** Profile link; the byline is plain text when omitted. */
    href?: string;
  };
  /** Link target for a category label, or `null`/omitted for plain text (no public category page). */
  categoryHref?: (slug: string) => string | null;
  canEdit: boolean;
  editHref: string;
  labels: { published: string; updated: string; edit: string };
};

/** Header, cover and body shared by the artist and the official journal detail pages. */
export function JournalArticle({
  journal,
  locale,
  author,
  categoryHref,
  canEdit,
  editHref,
  labels,
}: JournalArticleProps) {
  const publishedRaw = journal.published_at ?? journal.created_at;
  const published = formatEditorialDate(publishedRaw, locale);
  const updated = formatEditorialDate(journal.updated_at, locale);
  const showUpdated =
    Boolean(updated) &&
    utcDayKey(publishedRaw) !== utcDayKey(journal.updated_at);

  const categoryItems = journal.categories
    .map((c) => ({
      name: c.name?.trim() ?? "",
      href: c.slug ? (categoryHref?.(c.slug) ?? null) : null,
    }))
    .filter((c) => Boolean(c.name));

  return (
    <article className="mx-auto w-full max-w-6xl">
      <header className="flex w-full flex-col gap-5">
        {categoryItems.length > 0 || canEdit ? (
          <div className="flex flex-wrap items-center justify-between gap-4">
            {categoryItems.length > 0 ? (
              <p className={EDITORIAL_LABEL_CLASS}>
                {categoryItems.map(({ name, href }, idx) => (
                  <span key={name}>
                    {idx > 0 ? (
                      <span
                        aria-hidden="true"
                        className="mx-2 text-text-muted/50"
                      >
                        /
                      </span>
                    ) : null}
                    {href ? (
                      <Link
                        href={href}
                        className="inline-flex min-h-11 items-center transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em"
                      >
                        {name}
                      </Link>
                    ) : (
                      name
                    )}
                  </span>
                ))}
              </p>
            ) : (
              <span />
            )}

            {canEdit ? (
              <Link
                href={editHref}
                className={cn(
                  EDITORIAL_LINK_CLASS,
                  "inline-flex min-h-11 items-center gap-1.5 text-text-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em",
                )}
              >
                <Pencil className="size-3" aria-hidden="true" />
                {labels.edit}
              </Link>
            ) : null}
          </div>
        ) : null}

        <h1 className={cn(editorialHeadlineClass("page"), "w-full")}>
          {journal.title}
        </h1>

        {journal.seo_description?.trim() ? (
          <p className={cn(EDITORIAL_STANDFIRST_CLASS, "max-w-3xl")}>
            {journal.seo_description.trim()}
          </p>
        ) : null}

        <div className="mt-2 flex flex-col gap-4 border-t border-border pt-5 tablet:flex-row tablet:items-center tablet:justify-between">
          {/* Writer byline */}
          <JournalByline
            name={author.name}
            profession={author.profession}
            avatar={author.avatar}
            href={author.href}
          />

          {/* Publication dates — right-aligned on the same row as the writer byline */}
          {published ? (
            <div className="flex flex-col items-start gap-1 text-left tablet:items-end tablet:text-right">
              <p className="font-sans! text-xs! font-normal! leading-snug! tracking-wide! text-text-muted tabular-nums">
                <span>{labels.published} </span>
                <time dateTime={published.iso} className="text-text">
                  {published.label}
                </time>
              </p>

              {showUpdated && updated ? (
                <p className="font-sans! text-xs! font-normal! leading-snug! tracking-wide! text-text-muted/80 tabular-nums">
                  <span>{labels.updated} </span>
                  <time dateTime={updated.iso}>{updated.label}</time>
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </header>

      {journal.cover_image ? (
        <figure className="mt-10 tablet:mt-14">
          <div className="relative aspect-[16/9] w-full overflow-hidden bg-fg">
            <NextImage
              src={journal.cover_image}
              alt={journal.title}
              fill
              priority
              sizes="(min-width: 1280px) 1152px, 100vw"
              className="object-cover"
            />
          </div>
        </figure>
      ) : null}

      <div className="mt-12 w-full tablet:mt-16">
        <JournalContent content={journal.content} />
      </div>
    </article>
  );
}
