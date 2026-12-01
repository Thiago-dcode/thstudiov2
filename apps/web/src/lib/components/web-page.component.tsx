import { RICH_TEXT_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import {
  EDITORIAL_LABEL_CLASS,
  EDITORIAL_STANDFIRST_CLASS,
  EditorialLabel,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { Pencil } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { ExpandableStandfirst } from "./expandable-standfirst";
import { RichText } from "./rich-text/rich-text";

const Container = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => {
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-(--breakpoint-ultrawide) px-5 py-6 md:px-12 tablet:py-10 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-700",
        className,
      )}
    >
      {children}
    </div>
  );
};

/**
 * Left-aligned on a phone, where it lines up with the breadcrumb and a long centred title wraps
 * raggedly; centred from md. `children` (e.g. an EditLink) go on their own row below the text —
 * an icon beside the title broke its wrapping. The base element rules in globals.css are
 * unlayered and beat plain utilities, hence the `!` on the sizes. Editorial type (see the
 * `a11studio-design` skill): optional metadata label, large light serif title, italic standfirst.
 */
const Header = ({
  title,
  description,
  richDescription,
  label,
  qualifier,
  align = "center",
  aside,
  children,
}: {
  title: string;
  description?: string;
  /**
   * Stored portfolio/collection description (sanitized HTML, or legacy plain text). Rendered as rich
   * text in place of `description`, in either alignment.
   */
  richDescription?: string;
  /** Small uppercase metadata line above the title (`ARTISTS / LISBON`). */
  label?: ReactNode;
  /** The part after the slash in `label` (`PLACE / MADRID, SPAIN`). */
  qualifier?: ReactNode;
  /**
   * `start`: full-width and left-aligned at every size, lined up with the content below it (the
   * artist's portfolio, collection and media pages). The default stays centred from md.
   */
  align?: "center" | "start";
  /** Quiet metadata on the right of a `start` header, bottom-aligned with the text (`45 PIECES`). */
  aside?: ReactNode;
  children?: ReactNode;
}) => {
  if (align === "start") {
    return (
      <header className="mt-8 mb-6 flex w-full md:mt-10 flex-col gap-5 md:mb-8 md:flex-row md:items-end md:justify-between md:gap-12">
        <div className="flex min-w-0 max-w-6xl flex-col items-start gap-5">
          {label ? (
            <EditorialLabel qualifier={qualifier}>{label}</EditorialLabel>
          ) : null}
          <h1 className={cn(editorialHeadlineClass("section"), "text-balance")}>
            {title}
          </h1>
          {richDescription ? (
            // RichText sanitizes here, on the server, and only wraps a non-empty result in the
            // client standfirst, so the sanitizer never reaches the client component and a row
            // that sanitizes to nothing leaves no empty wrapper.
            <RichText
              html={richDescription}
              allowedTags={RICH_TEXT_DESCRIPTION_ALLOWED_TAGS}
              wrap={(content) => (
                <ExpandableStandfirst
                  as="div"
                  className={cn(
                    EDITORIAL_STANDFIRST_CLASS,
                    "max-w-5xl text-pretty md:text-xl!",
                  )}
                >
                  {content}
                </ExpandableStandfirst>
              )}
            />
          ) : description ? (
            <ExpandableStandfirst
              className={cn(
                EDITORIAL_STANDFIRST_CLASS,
                "max-w-5xl text-pretty md:text-xl!",
              )}
            >
              {description}
            </ExpandableStandfirst>
          ) : null}
        </div>
        {/* Actions (e.g. EditLink) sit on the right with the metadata, out of the reading column. */}
        {aside || children ? (
          <div className="flex w-full shrink-0 flex-row items-center justify-between gap-4 md:w-auto md:flex-col md:items-end md:justify-start md:gap-3">
            {children}
            {aside ? (
              <p className={cn(EDITORIAL_LABEL_CLASS, "tabular-nums")}>
                {aside}
              </p>
            ) : null}
          </div>
        ) : null}
      </header>
    );
  }

  return (
    <header className="mx-auto mb-10 flex w-full max-w-4xl flex-col items-start gap-5 md:mb-16 md:items-center md:text-center">
      {label ? (
        <EditorialLabel qualifier={qualifier}>{label}</EditorialLabel>
      ) : null}
      <h1 className={cn(editorialHeadlineClass("section"), "text-balance")}>
        {title}
      </h1>
      {richDescription ? (
        // Same column as the plain standfirst below; RichText renders nothing if the
        // sanitized result is empty.
        <RichText
          html={richDescription}
          allowedTags={RICH_TEXT_DESCRIPTION_ALLOWED_TAGS}
          className={cn(
            EDITORIAL_STANDFIRST_CLASS,
            "max-w-3xl text-pretty md:text-xl!",
          )}
        />
      ) : description ? (
        // Portfolio and collection descriptions run long: a wide column (~75 characters at
        // text-xl) so they read as a standfirst, not a narrow ribbon.
        <p
          className={cn(
            EDITORIAL_STANDFIRST_CLASS,
            "max-w-3xl text-pretty md:text-xl!",
          )}
        >
          {description}
        </p>
      ) : null}
      {children}
    </header>
  );
};

const EditLink = ({ href, label }: { href: string; label: string }) => {
  return (
    <Link
      href={href}
      className="mt-1 inline-flex items-center gap-1.5 border-b border-border-em pb-1 text-xs uppercase tracking-[0.24em] text-text-muted transition-colors hover:border-text hover:text-text"
    >
      <Pencil className="size-3" />
      {label}
    </Link>
  );
};

const DEFAULT_LIST_COLUMNS =
  "grid-cols-2 phone-lg:grid-cols-3 tablet-lg:grid-cols-4 desktop:grid-cols-5 desktop-lg:grid-cols-6 ultrawide:grid-cols-7";

/** `columns` replaces the default column classes, e.g. for landscape cards that need fewer. */
const List = ({
  children,
  columns = DEFAULT_LIST_COLUMNS,
}: {
  children: Iterable<ReactNode>;
  columns?: string;
}) => {
  return (
    <section
      className={`grid w-full gap-x-4 gap-y-8 tablet:gap-x-6 tablet:gap-y-10 ${columns}`}
    >
      {Array.from(children)}
    </section>
  );
};

export default {
  Container,
  Header,
  EditLink,
  List,
};
