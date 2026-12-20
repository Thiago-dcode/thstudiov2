"use client";

import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import { useTranslations } from "next-intl";
import type { SwitchBlocker } from "./card-editing-state";

type Props = {
  /** What opening this entry would interrupt; `null` keeps the dialog closed. */
  blocker: SwitchBlocker | null;
  onClose: () => void;
  /** Open the entry that is saving or has the unsaved draft. */
  onGoToOther: () => void;
  /** Open the entry whose card was clicked. */
  onOpenThis: () => void;
};

export function EntrySwitchWarningDialog({
  blocker,
  onClose,
  onGoToOther,
  onOpenThis,
}: Props) {
  const t = useTranslations("atelier.common.moduleCard");

  return (
    <Dialog
      open={blocker !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-sm">
        {blocker?.kind === "saving" ? (
          <>
            <DialogHeader>
              <DialogTitle className="text-base">
                {t("switchWhileSaving.title")}
              </DialogTitle>
              <DialogDescription className="text-sm">
                {t.rich("switchWhileSaving.description", {
                  title: blocker.title,
                  b: (chunks) => (
                    <span className="font-semibold text-text">{chunks}</span>
                  ),
                })}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 px-4"
                onClick={onGoToOther}
              >
                {t("switchWhileSaving.goTo", { title: blocker.title })}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-11 px-4"
                onClick={onClose}
              >
                {t("switchWhileSaving.wait")}
              </Button>
              <Button
                type="button"
                size="sm"
                className="min-h-11 px-4"
                onClick={onOpenThis}
              >
                {t("switchWhileSaving.openAnyway")}
              </Button>
            </div>
          </>
        ) : blocker?.kind === "unsaved" ? (
          <>
            <DialogHeader>
              <DialogTitle className="text-base">
                {t("switchWithUnsaved.title")}
              </DialogTitle>
              <DialogDescription className="text-sm">
                {t.rich("switchWithUnsaved.description", {
                  title: blocker.title,
                  b: (chunks) => (
                    <span className="font-semibold text-text">{chunks}</span>
                  ),
                })}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 w-full"
                onClick={onGoToOther}
              >
                {t("switchWithUnsaved.back")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="min-h-11 w-full"
                onClick={onOpenThis}
              >
                {t("switchWithUnsaved.discard")}
              </Button>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
