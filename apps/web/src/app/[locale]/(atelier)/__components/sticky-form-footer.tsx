import { cn } from "@repo/ui/lib/utils";
import type { ReactNode } from "react";

type StickyFormFooterProps = {
  children: ReactNode;
  className?: string;
  /** Optional content above the main footer row (e.g. step progress). */
  top?: ReactNode;
};

export function StickyFormFooter({
  children,
  className,
  top,
}: StickyFormFooterProps) {
  return (
    <div
      // The atelier's floating panels (upload status, alerts) look for this to sit above the footer.
      data-sticky-form-footer
      // The negative bottom cancels the scroll container's padding (AdminPageContainer
      // `p-4 sm:p-6`), which sticky offsets by, so the footer pins flush to the bottom edge with
      // no gap for content to scroll through. Same values as the -mx that cancel the side padding.
      className={cn(
        "sticky -bottom-4 z-20 -mx-4 mt-6 border-t border-border bg-bg px-4 py-3 sm:-bottom-6 sm:-mx-6 sm:mt-10 sm:px-6 sm:py-4",
        className,
      )}
    >
      {top}
      {children}
    </div>
  );
}
