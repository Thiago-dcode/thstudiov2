import { RICH_TEXT_DESCRIPTION_ALLOWED_TAGS } from "@repo/common-lib/constants/rich-text";
import { artistPath } from "@repo/common-lib/utils/artist-path";
import {
  EDITORIAL_LABEL_CLASS,
  EDITORIAL_STANDFIRST_CLASS,
  EditorialLabel,
  editorialHeadlineClass,
} from "@repo/ui/components/custom/editorial";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@repo/ui/components/shadcn/breadcrumb";
import { cn } from "@repo/ui/lib/utils";
import { ArrowLeft, ChevronRight, Pencil } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { Fragment, type ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { ExpandableStandfirst } from "@/lib/components/expandable-standfirst";
import { RichText } from "@/lib/components/rich-text/rich-text";
import { ArtistFooterContact } from "./artist-footer-contact";
import { BackToTopButton } from "./back-to-top-button";

export type BreadcrumbEntry = {
  url: string;
  title: string;
  isActive: boolean;
};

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

const Breadcrumbs = async ({
  username,
  items = [],
  backUrl,
  className,
}: {
  username: string;
  items?: BreadcrumbEntry[];
  backUrl?: string;
  className?: string;
}) => {
  const [t] = await Promise.all([
    getTranslations("artists"),
    // getArtistShareReady(username),
  ]);
  const allItems: BreadcrumbEntry[] = [
    {
      url: artistPath(username),
      title: `@${username}`.toUpperCase(),
      isActive: items.length === 0,
    },
    ...items,
  ];

  return (
    <Breadcrumb
      className={cn(
        "mb-12 flex w-full gap-4 tablet:mb-16 laptop:mb-20",
        className,
      )}
    >
      <BreadcrumbList className="gap-2 tracking-wider text-text-muted">
        {backUrl && (
          <BreadcrumbItem>
            <BreadcrumbLink asChild>
              <Link
                href={backUrl}
                aria-label={t("breadcrumb.goBack")}
                className="inline-flex cursor-pointer items-center gap-1.5 text-xs uppercase tracking-wider text-text-muted/70 transition-colors hover:text-text"
              >
                <ArrowLeft className="size-3.5" />
                <span>{t("breadcrumb.goBack")}</span>
              </Link>
            </BreadcrumbLink>
          </BreadcrumbItem>
        )}
        {allItems.map((item, index) => (
          <Fragment key={`${index}-${item.url}`}>
            <BreadcrumbItem className="gap-2">
              {item.isActive ? (
                <BreadcrumbPage className=" font-normal tracking-wider text-text-muted cursor-default">
                  {item.title}
                </BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <Link
                    href={item.url}
                    className="cursor-pointer tracking-wider text-text-muted transition-colors hover:text-text"
                  >
                    {item.title}
                  </Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
            {index < allItems.length - 1 && (
              <BreadcrumbSeparator className="[&>svg]:size-3">
                <ChevronRight className="size-3" />
              </BreadcrumbSeparator>
            )}
          </Fragment>
        ))}
      </BreadcrumbList>
      {/* No share affordance until the profile is complete enough to represent the artist. */}
      {/* {shareReady && (
        <TrackedShareButton
          username={username}
          title={`@${username}`}
          ariaLabel={t("shareProfile")}
        />
      )} */}
    </Breadcrumb>
  );
};

/**
 * Resource on the left (place label, title, standfirst); the piece count + edit link bottom right.
 * On a phone they stack below the resource. The text column is `min-w-0` and breaks long words so a
 * long title wraps instead of scrolling the page sideways. The base element rules in globals.css are
 * unlayered and beat plain utilities, hence the `!` on the sizes.
 */
const Header = async ({
  resource,
  edit,
}: {
  resource: {
    title: string;
    description?: string;
    /** Stored portfolio/collection description (sanitized HTML, or legacy plain text). Wins over `description`. */
    richDescription?: string;
    /** Shown as `PLACE / MADRID, SPAIN` above the title. */
    location?: string;
    /** Number of pieces (`45 PIECES`), bottom right. */
    items?: number;
  };
  /** Owner-only edit link, bottom right. Pass it only when the viewer can edit. */
  edit?: { link: string; name: string };
}) => {
  const { title, description, richDescription, location, items } = resource;
  const t = await getTranslations("artists");

  return (
    <header className="mt-8 mb-6 flex w-full min-w-0 flex-col gap-8 md:mt-10 md:mb-8 md:flex-row md:justify-between md:gap-12">
      <div className="flex min-w-0 max-w-6xl flex-col items-start gap-5 wrap-break-word">
        {location ? (
          <EditorialLabel qualifier={location}>
            {t("media.placeLabel")}
          </EditorialLabel>
        ) : null}
        <h1
          className={cn(
            editorialHeadlineClass("section"),
            "max-w-full text-balance",
          )}
        >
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
      {items !== undefined || edit ? (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 md:shrink-0 md:flex-col md:items-end md:justify-end md:self-end">
          {items !== undefined ? (
            <p className={cn(EDITORIAL_LABEL_CLASS, "tabular-nums")}>
              {t("pieceCount", { count: items })}
            </p>
          ) : null}
          {edit ? <EditLink href={edit.link} label={edit.name} /> : null}
        </div>
      ) : null}
    </header>
  );
};

const EditLink = ({ href, label }: { href: string; label: string }) => {
  return (
    <Link
      href={href}
      className="mt-1 inline-flex items-center gap-1.5 border-b border-border-em pb-1 text-xs uppercase tracking-wider text-text-muted transition-colors hover:border-text hover:text-text"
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

/** End of a resource page: a hairline, then the way back up, on the right. */
/**
 * Closes every artist page: "Contact {name}" on the left (dialog prefilled with `contactSubject`,
 * built with `getContactSubject`), back to top on the right.
 */
const Footer = async ({
  contactSubject,
  className,
}: {
  contactSubject?: string;
  className?: string;
}) => {
  const t = await getTranslations("artists");
  return (
    <footer
      className={cn(
        "mt-16 flex flex-wrap items-end justify-between gap-x-6 gap-y-4 border-t border-border pt-4 tablet:mt-24",
        className,
      )}
    >
      <ArtistFooterContact defaultSubject={contactSubject} />
      {/* ml-auto keeps it on the right when there is no contact button (no artist in context). */}
      <div className="ml-auto">
        <BackToTopButton label={t("backToTop")} />
      </div>
    </footer>
  );
};

export default {
  Container,
  Breadcrumbs,
  Header,
  List,
  Footer,
};
