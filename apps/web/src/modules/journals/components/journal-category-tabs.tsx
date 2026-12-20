"use client";

import { cn } from "@repo/ui/lib/utils";
import { useEffect, useRef } from "react";
import { Link } from "@/i18n/navigation";

export type JournalCategoryTab = {
  key: string;
  label: string;
  href: string;
  active: boolean;
};

/**
 * Category filter as a row of underlined tabs on a shared hairline. The active tab is brighter,
 * bolder and carries a thick underline (not colour alone, so it also survives forced-colours
 * mode). When the row overflows it scrolls sideways with no scrollbar, fades out at the edges so
 * a clipped tab reads as "more this way", and opens with the active tab in view.
 */
export function JournalCategoryTabs({
  tabs,
  ariaLabel,
}: {
  tabs: JournalCategoryTab[];
  ariaLabel: string;
}) {
  const navRef = useRef<HTMLElement>(null);

  // Scroll the row itself (never the page) so a tab deep in the list is visible on load.
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !active) return;
    const target =
      active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
    nav.scrollTo({ left: Math.max(0, target) });
  }, []);

  return (
    <nav
      ref={navRef}
      aria-label={ariaLabel}
      className="min-w-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,transparent,black_1rem,black_calc(100%-2rem),transparent)] tablet:border-b tablet:border-border"
    >
      <ul className="m-0 flex w-max list-none items-stretch gap-1 px-4 p-0 tablet:gap-3 tablet:px-0">
        {tabs.map((tab) => (
          <li key={tab.key} className="m-0 p-0">
            <Link
              href={tab.href}
              aria-current={tab.active ? "page" : undefined}
              className={cn(
                "-mb-px inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-border-em",
                tab.active
                  ? "border-text font-semibold text-text"
                  : "border-transparent text-text-muted hover:border-border-em hover:text-text",
              )}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
