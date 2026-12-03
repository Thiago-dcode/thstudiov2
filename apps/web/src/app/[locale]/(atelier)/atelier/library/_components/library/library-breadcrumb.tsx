"use client";

import type { UserFolderCrumb } from "@repo/common-lib/types/user-folder";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/shadcn/dropdown-menu";
import { ChevronRight, MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { useLibrary } from "./library";

/** How many steps of the path stay visible; the ones above them collapse into a menu. */
const MAX_VISIBLE_CRUMBS = 3;

const crumbClass =
  "inline-flex min-h-11 items-center truncate text-xs text-text-muted transition-colors hover:text-text";

/**
 * The path to the open folder: `… > folder > folder > folder`. The last three steps show, the
 * rest sit in the `…` menu. Hidden at the root, where the title already says where you are.
 */
export function LibraryBreadCrumb() {
  const t = useTranslations("atelier.library");
  const { folder, folderHref } = useLibrary();
  const crumbs = folder.breadcrumb;

  if (crumbs.length <= 1) return null;

  const hidden = crumbs.slice(0, -MAX_VISIBLE_CRUMBS);
  const visible = crumbs.slice(-MAX_VISIBLE_CRUMBS);
  const label = (crumb: UserFolderCrumb) =>
    crumb.is_root ? t("backToLibrary") : crumb.name;

  return (
    <nav aria-label={t("breadcrumbLabel")}>
      <ol className="flex min-w-0 flex-wrap items-center gap-1.5">
        {hidden.length > 0 && (
          <li className="flex items-center gap-1.5">
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label={t("moreFolders")}
                className="inline-flex size-11 items-center justify-center text-text-muted transition-colors hover:text-text"
              >
                <MoreHorizontal aria-hidden className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                {hidden.map((crumb) => (
                  <DropdownMenuItem key={crumb.public_id} asChild>
                    <Link href={folderHref(crumb)}>{label(crumb)}</Link>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <ChevronRight aria-hidden className="size-3.5 text-text-muted" />
          </li>
        )}
        {visible.map((crumb, index) => {
          const isCurrent = index === visible.length - 1;
          return (
            <li
              key={crumb.public_id}
              className="flex min-w-0 items-center gap-1.5"
            >
              {isCurrent ? (
                <span
                  aria-current="page"
                  className={`${crumbClass} font-medium text-text`}
                >
                  {label(crumb)}
                </span>
              ) : (
                <>
                  <Link href={folderHref(crumb)} className={crumbClass}>
                    {label(crumb)}
                  </Link>
                  <ChevronRight
                    aria-hidden
                    className="size-3.5 shrink-0 text-text-muted"
                  />
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
