import {
  EditorialHeader,
  EditorialLabel,
} from "@repo/ui/components/custom/editorial";
import { cn } from "@repo/ui/lib/utils";
import { ArrowRight, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { ScrollHashLink } from "./scroll-hash-link";

/**
 * One screen below the fixed header (`h-20` + `main`'s `pt-20`): a section this tall fills exactly
 * what is visible once the arrows scroll it to the top.
 */
export const FULL_SCREEN_MIN_H = "min-h-[calc(100svh-5rem)]";
/** Exactly one screen, for sections whose content would otherwise grow them (the hero's grid). */
export const FULL_SCREEN_H = "h-[calc(100svh-5rem)]";
/**
 * The homepage's one text column: width and gutters every section's header and content share, so
 * labels and headlines start on the same line from section to section. Pass it to
 * `WebSection.Container`. Full-bleed sections (hero, value pillars) opt out on purpose.
 */
export const LANDING_COLUMN_CLASS =
  "max-w-(--breakpoint-desktop-lg) px-5 tablet:px-10 laptop:px-12";

function Root({
  children,
  className,
  id,
}: {
  children: ReactNode;
  className?: string;
  id?: string;
}) {
  return (
    // scroll-mt-20: in-page scrolls stop below the fixed header, on the section's first pixel.
    <section id={id} className={cn("relative scroll-mt-20", className)}>
      {children}
    </section>
  );
}

function Container({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative mx-auto w-full max-w-(--breakpoint-ultrawide) px-2 py-4",
        className,
      )}
    >
      {children}
    </div>
  );
}

// The editorial primitives live in `@repo/ui` so every public page shares them; re-exported here
// so landing sections keep one import.
export {
  EDITORIAL_LINK_CLASS,
  editorialNumber,
} from "@repo/ui/components/custom/editorial";

function ActionLink({
  href,
  children,
  className,
  iconClassName,
}: {
  href: string;
  children: ReactNode;
  className?: string;
  iconClassName?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "group inline-flex items-center gap-2 text-base font-medium tracking-wider transition-colors text-text hover:text-text-muted",
        className,
      )}
    >
      {children}
      <ArrowRight
        className={cn(
          "size-3.5 transition-transform group-hover:translate-x-0.5",
          iconClassName,
        )}
      />
    </Link>
  );
}

function NextSectionLink({
  href,
  ariaLabel,
  className,
}: {
  href: `#${string}`;
  ariaLabel: string;
  className?: string;
}) {
  return (
    <>
      <ScrollHashLink
        href={href}
        aria-label={ariaLabel}
        className={cn(
          "hidden phone-xs:block  z-100 absolute bottom-6 left-1/2 -translate-x-1/2 p-3 text-text-muted/50 transition-colors hover:text-text focus-visible:text-text",
          className,
        )}
      >
        <ChevronDown
          className="size-5 next-section-bounce text-text-muted"
          aria-hidden="true"
        />
      </ScrollHashLink>
      <style>{`
@media (prefers-reduced-motion: no-preference) {
  .next-section-bounce {
    animation: next-section-float 2.4s ease-in-out infinite;
  }
  @keyframes next-section-float {
    0%, 100% { transform: translateY(0); }
    50% { transform: translateY(5px); }
  }
}
`}</style>
    </>
  );
}

/**
 * Props every homepage section receives from the page's `SECTIONS` list: its own anchor id and the
 * id of the section after it, so "scroll to next" links follow the list order instead of a
 * hard-coded anchor that goes stale when sections are reordered.
 */
export type LandingSectionProps = {
  id: string;
  nextSectionId?: string;
  /** Position in the page's list (hero = 0), for editorial `SECTION / 001` labels. */
  index?: number;
};

export const WebSection = Object.assign(Root, {
  Container,
  Label: EditorialLabel,
  EditorialHeader,
  ActionLink,
  NextSectionLink,
});
