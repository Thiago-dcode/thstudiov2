"use client";

import type { UpdateManyMediaFields } from "@repo/common-lib/types/media";
import type { UserFolder } from "@repo/common-lib/types/user-folder";
import { Button } from "@repo/ui/components/shadcn/button";
import { Checkbox } from "@repo/ui/components/shadcn/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import { Label } from "@repo/ui/components/shadcn/label";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useMedia } from "@/modules/media/providers/media.provider";
import { isUnsavedDraft } from "@/modules/media/utils/media-draft";
import {
  BatchEditMediaFields,
  useBatchEditMediaFields,
} from "./batch-edit-media-fields";

export type FolderBatchEditApply = (input: {
  include_children: boolean;
  update: UpdateManyMediaFields;
}) => void;

/** The form lives only while the dialog is open, so every field is back on Keep next time. */
function FolderBatchEditMediaForm({
  folder,
  isPending,
  onApply,
  onClose,
}: {
  folder: UserFolder;
  isPending: boolean;
  onApply: FolderBatchEditApply;
  onClose: () => void;
}) {
  const t = useTranslations("atelier.library.folderBatchEdit");
  const tBatch = useTranslations("atelier.media.batchEdit");
  const tGrid = useTranslations("atelier.media.grid");
  const { mediaUploads } = useMedia();
  const checkboxId = useId();
  const hintId = `${checkboxId}-hint`;
  const [includeChildren, setIncludeChildren] = useState(false);
  const subfolders = String(includeChildren);
  const { fields, update, missing, changes } = useBatchEditMediaFields(
    (key, values) => t(`summary.${key}`, { ...values, subfolders }),
  );

  // Which of them sit in this folder isn't known here, so any unsaved draft is worth the warning.
  const hasDrafts = mediaUploads.some(isUnsavedDraft);
  const canApply =
    changes.length > 0 && !Object.values(missing).some(Boolean) && !isPending;

  const handleApply = () => {
    if (!canApply) return;
    onApply({ include_children: includeChildren, update });
  };

  return (
    <>
      <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-12 text-left">
        <DialogTitle className="text-lg!">
          {folder.is_root ? t("titleRoot") : t("title")}
        </DialogTitle>
        <DialogDescription className="text-sm! [overflow-wrap:anywhere]">
          {folder.is_root
            ? t("descriptionRoot")
            : t("description", { name: folder.name })}
        </DialogDescription>
      </DialogHeader>

      {/* Only the fields scroll: the summary and the buttons stay in view. */}
      <div className="max-h-[70dvh] min-h-32 shrink space-y-6 overflow-y-auto overscroll-contain px-5 py-5">
        <BatchEditMediaFields fields={fields} />

        <div className="flex items-start gap-3">
          <Checkbox
            id={checkboxId}
            checked={includeChildren}
            onCheckedChange={(checked) => setIncludeChildren(checked === true)}
            aria-describedby={hintId}
            disabled={isPending}
          />
          <div className="flex min-w-0 flex-col gap-1">
            <Label
              htmlFor={checkboxId}
              className="cursor-pointer text-sm font-normal leading-5"
            >
              {t("includeChildren")}
            </Label>
            <span
              id={hintId}
              className="block text-xs leading-relaxed text-text-muted"
            >
              {t("includeChildrenHint")}
            </span>
          </div>
        </div>
      </div>

      <div className="shrink-0 space-y-3 border-t border-border px-5 py-4">
        <div
          aria-live="polite"
          className="max-h-36 space-y-2 overflow-y-auto text-xs leading-relaxed"
        >
          {changes.length > 0 ? (
            <ul
              aria-label={tBatch("summaryLabel")}
              className="space-y-1 text-text"
            >
              {changes.map((change) => (
                <li key={change.key} className="break-words">
                  {change.text}
                </li>
              ))}
            </ul>
          ) : (
            <span className="block text-text-muted">
              {tBatch("nothingYet")}
            </span>
          )}
          <span className="block text-text-muted">{t("skipNote")}</span>
          {hasDrafts && (
            <span className="block border-l-2 border-border-em pl-2 text-text">
              {t("draftWarning")}
            </span>
          )}
          {isPending && (
            <span className="block text-text-muted">{t("busy")}</span>
          )}
        </div>
        <div className="flex gap-2 phone-lg:justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 flex-1 px-4 phone-lg:flex-none"
            onClick={onClose}
            disabled={isPending}
          >
            {tGrid("cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="h-11 flex-1 px-4 phone-lg:flex-none"
            disabled={!canApply}
            onClick={handleApply}
          >
            {isPending && <Spinner className="size-4" />}
            {t("apply")}
          </Button>
        </div>
      </div>
    </>
  );
}

/**
 * Title, categories, location and visibility, changed on every media in a folder (and, opted in,
 * its subfolders). The server picks the media; busy and blocked ones are skipped.
 */
export function FolderBatchEditMediaDialog({
  folder,
  open,
  onOpenChange,
  onApply,
  isPending,
  onCloseAutoFocus,
}: {
  folder: UserFolder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: FolderBatchEditApply;
  /** The edit is saving: the dialog stays open and locked until it settles. */
  isPending: boolean;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const handleOpenChange = (next: boolean) => {
    if (!next && isPending) return;
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        // Escape closes an open picker list first, not the whole dialog with it.
        onEscapeKeyDown={(e) => {
          if (
            e.target instanceof HTMLElement &&
            e.target.getAttribute("aria-expanded") === "true"
          ) {
            e.preventDefault();
          }
        }}
        onCloseAutoFocus={onCloseAutoFocus}
        className="left-4 right-4 z-100 mx-auto flex max-w-lg flex-col gap-0 overflow-x-hidden p-0"
      >
        <FolderBatchEditMediaForm
          folder={folder}
          isPending={isPending}
          onApply={onApply}
          onClose={() => handleOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}
