"use client";

import type { UserFolder } from "@repo/common-lib/types/user-folder";
import { Button } from "@repo/ui/components/shadcn/button";
import { Checkbox } from "@repo/ui/components/shadcn/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import { Label } from "@repo/ui/components/shadcn/label";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { useCollection } from "@/modules/collections/providers/create-update-collection.provider";
import { usePortfolio } from "@/modules/portfolios/providers/create-update-portfolio.provider";
import { useLibrary } from "./library";
import { type FolderResource, folderResourceHref } from "./media.params";

/** Starts a resource create flow with media from the selected library folder. */
export function InitiateResourceDialog({
  folder,
  onClose,
  restoreFocus,
  resource,
}: {
  folder: UserFolder;
  onClose: () => void;
  restoreFocus: () => void;
  resource: FolderResource;
}) {
  const router = useRouter();
  const t = useTranslations("atelier.library.folderResource");
  const checkboxId = useId();
  const [includeChildren, setIncludeChildren] = useState(false);
  const [isNavigating, startNavigation] = useTransition();
  const { currentCollection } = useCollection();
  const { currentPortfolio } = usePortfolio();
  const editing =
    resource === "portfolio" ? currentPortfolio : currentCollection;
  const { query } = useLibrary();
  const href = folderResourceHref(
    resource,
    folder.public_id,
    includeChildren,
    query,
  );

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent
        className="inset-x-4 sm:max-w-sm"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t(`${resource}.title`)}</DialogTitle>
          <DialogDescription className="break-words">
            {t(`${resource}.description`, { name: folder.name })}
          </DialogDescription>
        </DialogHeader>

        <p className="text-sm! text-text-muted">{t("publicMediaOnly")}</p>

        {editing ? (
          <p role="status" className="text-sm! text-warning">
            {t(`${resource}.replaceEdit`)}
          </p>
        ) : null}

        <div className="flex items-start gap-3">
          <Checkbox
            id={checkboxId}
            checked={includeChildren}
            onCheckedChange={(checked) => setIncludeChildren(checked === true)}
          />
          <Label
            htmlFor={checkboxId}
            className="cursor-pointer text-sm font-normal leading-5"
          >
            {t("includeChildren")}
          </Label>
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            type="button"
            disabled={isNavigating}
            onClick={() => startNavigation(() => router.push(href))}
          >
            {t("continue")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
