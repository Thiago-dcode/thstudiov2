"use client";

import { MAX_MEDIA_UPDATE_BATCH } from "@repo/common-lib/constants/limits";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import { toast } from "@repo/ui/sonner";
import { useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { useMedia } from "@/modules/media/providers/media.provider";
import { useSelectMedia } from "@/modules/media/providers/select-media.provider";
import {
  draftConflictsWithBatch,
  isUnsavedDraft,
} from "@/modules/media/utils/media-draft";
import {
  BatchEditMediaFields,
  useBatchEditMediaFields,
} from "./batch-edit-media-fields";

/** The form lives only while the dialog is open, so every field is back on Keep next time. */
function BatchEditMediaForm({ onClose }: { onClose: () => void }) {
  const t = useTranslations("atelier.media.batchEdit");
  const tGrid = useTranslations("atelier.media.grid");
  const router = useRouter();
  const { updateManyMedia, isUpdatingManyMedia, mediaUploads } = useMedia();
  const { selectedMedia, selectionCount, unSelectAll } = useSelectMedia();
  const count = selectionCount;
  const { fields, update, missing, changes } = useBatchEditMediaFields(
    (key, values) => t(`summary.${key}`, { ...values, count }),
  );

  const conflicts = selectedMedia.filter((media) => {
    const upload = mediaUploads.find(
      (entry) => entry.id === media.id || entry.data?.id === media.id,
    );
    return (
      !!upload &&
      isUnsavedDraft(upload) &&
      draftConflictsWithBatch(upload.input, media, update)
    );
  }).length;
  const isOverLimit = count > MAX_MEDIA_UPDATE_BATCH;
  const canApply =
    count > 0 &&
    changes.length > 0 &&
    !Object.values(missing).some(Boolean) &&
    !isOverLimit &&
    !isUpdatingManyMedia;

  const handleApply = async () => {
    if (!canApply) return;
    const media = selectedMedia;
    onClose();
    unSelectAll();
    const result = await updateManyMedia({ media, update });
    if (!result.data) {
      toast.error(
        result.errors?.[0] ??
          result.inputErrors?.["update.title"] ??
          t("failed"),
      );
      return;
    }
    toast.success(t("success", { count: result.data.length }));
    // The server's rows: what a card keeping an unsaved draft compares against, and which media
    // still match the active filters.
    router.refresh();
  };

  return (
    <>
      <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-12 text-left">
        <DialogTitle className="text-lg!">{t("title")}</DialogTitle>
        <DialogDescription className="text-sm!">
          {t("description", { count })}
        </DialogDescription>
      </DialogHeader>

      {/* Only the fields scroll: the summary and the buttons stay in view. */}
      <div className="max-h-[70dvh] min-h-32 shrink space-y-6 overflow-y-auto overscroll-contain px-5 py-5">
        <BatchEditMediaFields fields={fields} />
      </div>

      <div className="shrink-0 space-y-3 border-t border-border px-5 py-4">
        <div
          aria-live="polite"
          className="max-h-36 space-y-2 overflow-y-auto text-xs leading-relaxed"
        >
          {changes.length > 0 ? (
            <ul aria-label={t("summaryLabel")} className="space-y-1 text-text">
              {changes.map((change) => (
                <li key={change.key} className="break-words">
                  {change.text}
                </li>
              ))}
            </ul>
          ) : (
            <span className="block text-text-muted">{t("nothingYet")}</span>
          )}
          {conflicts > 0 && (
            <span className="block border-l-2 border-border-em pl-2 text-text">
              {t("draftConflict", { count: conflicts })}
            </span>
          )}
          {isOverLimit && (
            <span className="block text-error">
              {t("overLimit", {
                max: MAX_MEDIA_UPDATE_BATCH,
                excess: count - MAX_MEDIA_UPDATE_BATCH,
              })}
            </span>
          )}
          {isUpdatingManyMedia && (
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
            {t("applyCount", { count })}
          </Button>
        </div>
      </div>
    </>
  );
}

/** Title, categories, location and visibility, changed on every selected media at once. */
export function BatchEditMediaDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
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
        className="left-4 right-4 z-100 mx-auto flex max-w-lg flex-col gap-0 overflow-x-hidden p-0"
      >
        <BatchEditMediaForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
