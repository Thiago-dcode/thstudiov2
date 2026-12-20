import { cn } from "@repo/ui/lib/utils";
import { Link } from "@/i18n/navigation";

export type JournalCategoryTab = {
  key: string;
  label: string;
  href: string;
  active: boolean;
};

/**
 * Category filter as a row of links. The active tab is filled and inverted (not colour alone: it is
 * also bolder and bordered, which keeps it visible in forced-colours mode). Only this row scrolls horizontally on small screens. */
export function JournalCategoryTabs({
  tabs,
  ariaLabel,
}: {
  tabs: JournalCategoryTab[];
  ariaLabel: string;
}) {
  return (
    <nav aria-label={ariaLabel} className="min-w-0 overflow-x-auto">
      <ul className="m-0 flex w-max list-none items-center gap-2 p-0">
        {tabs.map((tab) => (
          <li key={tab.key} className="m-0 p-0">
            <Link
              href={tab.href}
              aria-current={tab.active ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center whitespace-nowrap border px-4 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-border-em",
                tab.active
                  ? "border-text bg-text font-medium text-bg"
                  : "border-transparent text-text-muted hover:bg-fg-1 hover:text-text",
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
