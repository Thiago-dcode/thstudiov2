"use client";

import { Button } from "@repo/ui/components/shadcn/button";
import { cn } from "@repo/ui/lib/utils";
import { CheckCheck, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useSelectMedia } from "@/modules/media/providers/select-media.provider";
import { BatchMediaActionsMenu } from "./library-media-actions";
import { LibraryMoveDialog } from "./library-move-dialog";

/**
 * Floats at the bottom while media is selected: how many, select all on this page, the batch
 * actions (move among them), clear. Escape clears the selection (unless a menu or dialog is open,
 * which handles Escape itself).
 */
export function LibrarySelectionBar() {
  const t = useTranslations("atelier.library.selection");
  const { selectionCount, allSelected, selectAll, unSelectAll } =
    useSelectMedia();
  const [moving, setMoving] = useState(false);

  useEffect(() => {
    if (selectionCount === 0 || moving) return;
    const onKeyDown = (e: KeyboardEvent) => {
      // `defaultPrevented`: the menu or dialog that took this Escape may already be gone.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Escape belongs to an open menu or dialog first (closing Actions must not drop the selection).
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      unSelectAll();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectionCount, moving, unSelectAll]);

  return (
    <>
      <div
        role="toolbar"
        aria-label={t("toolbar")}
        // Hidden, not unmounted: the actions' dialogs live in here, and a delete in progress
        // empties the selection while its dialog is still open.
        className={cn(
          "fixed inset-x-0 bottom-4 z-40 mx-auto flex w-[calc(100%-2rem)] max-w-xl items-center gap-1 border border-border bg-fg p-1.5 shadow-[var(--shadow-strong)] animate-in fade-in-0 slide-in-from-bottom-4",
          selectionCount === 0 && "hidden",
        )}
      >
        <Button
          type="button"
          variant="ghost"
          size="icon"
          onClick={unSelectAll}
          aria-label={t("clear")}
          title={t("clear")}
          className="size-11"
        >
          <X className="size-4" />
        </Button>
        <p
          aria-live="polite"
          className="min-w-0 flex-1 truncate text-sm! font-medium text-text"
        >
          {t("count", { count: selectionCount })}
        </p>
        {!allSelected && (
          <Button
            type="button"
            variant="ghost"
            onClick={selectAll}
            aria-label={t("selectPage")}
            className="h-11 min-w-11 gap-1.5 px-3 text-xs"
          >
            <CheckCheck className="size-4" />
            <span className="hidden phone-lg:inline">{t("selectPage")}</span>
          </Button>
        )}
        {/* The bar's main control: edit, move, AI metadata, delete. */}
        <BatchMediaActionsMenu
          onMove={() => setMoving(true)}
          triggerClassName="h-11 gap-2 px-5 [&>span]:text-sm!"
        />
      </div>
      <LibraryMoveDialog open={moving} onOpenChange={setMoving} />
    </>
  );
}
