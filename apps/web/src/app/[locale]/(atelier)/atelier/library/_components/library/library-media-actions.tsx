"use client";

import {
  MAX_MEDIA_DELETE_BATCH,
  MAX_MEDIA_METADATA_BATCH,
} from "@repo/common-lib/constants/limits";
import type { Media } from "@repo/common-lib/types/media";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@repo/ui/components/shadcn/dropdown-menu";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { cn } from "@repo/ui/lib/utils";
import { toast } from "@repo/ui/sonner";
import {
  Brain,
  ChevronDown,
  FolderInput,
  Pencil,
  Trash2,
  Upload,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useMedia } from "@/modules/media/providers/media.provider";
import { useSelectMedia } from "@/modules/media/providers/select-media.provider";
import { useUserMetrics } from "@/modules/users/providers/user-metrics.provider";
import { BatchEditMediaDialog } from "./batch-edit-media-dialog";

// Controlled so the dialogs can be opened from the actions dropdown, whose items
// unmount on close and so cannot host a DialogTrigger.
type BatchDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function GenerateManyMediaMetadataDialog({
  open: isGenerateSeoDialogOpen,
  onOpenChange: setIsGenerateSeoDialogOpen,
}: BatchDialogProps) {
  const t = useTranslations("atelier.media.grid");
  const { generateManySeoMedia, isQueuingManyMetadata } = useMedia();
  const { selectedMedia, unSelectMany, unSelectAll } = useSelectMedia();
  const { aiCreditsInfo } = useUserMetrics();
  // One run takes at most MAX_MEDIA_METADATA_BATCH items; the rest stay selected for the next.
  const batch = selectedMedia.slice(0, MAX_MEDIA_METADATA_BATCH);
  const remaining = selectedMedia.length - batch.length;
  // The credits depend on the mix of images and videos, so this sums weighted cost over what
  // will actually be generated rather than counting items.
  const creditsAvailable = aiCreditsInfo.remaining;
  const creditsNeeded = batch.reduce(
    (sum, media) => sum + aiCreditsInfo.costFor(media.media_type),
    0,
  );
  const hasEnoughCredits = creditsAvailable >= creditsNeeded;
  const canGenerate =
    batch.length > 0 && hasEnoughCredits && !isQueuingManyMetadata;

  const handleGenerateSeo = async () => {
    if (!canGenerate) return;
    setIsGenerateSeoDialogOpen(false);
    if (remaining === 0) unSelectAll();
    else unSelectMany(batch.map((media) => media.id));
    await generateManySeoMedia(batch);
  };

  return (
    <Dialog
      open={isGenerateSeoDialogOpen}
      onOpenChange={setIsGenerateSeoDialogOpen}
    >
      <DialogContent className="max-w-md z-100">
        <DialogHeader>
          <DialogTitle className="text-lg!">
            {t("generateSeoTitle")}
          </DialogTitle>
          <DialogDescription className="text-sm!">
            {t("generateSeoDescription", { count: batch.length })}
          </DialogDescription>
        </DialogHeader>
        <div className="px-6 py-3 bg-fg-2/50 space-y-1">
          <div className="flex items-center justify-between text-sm!">
            <span className="text-text-muted">{t("creditsAvailable")}</span>
            <span className="font-medium">{creditsAvailable}</span>
          </div>
          <div className="flex items-center justify-between text-sm!">
            <span className="text-text-muted">{t("creditsNeeded")}</span>
            <span
              className={cn("font-medium", !hasEnoughCredits && "text-error")}
            >
              {creditsNeeded}
            </span>
          </div>
          {remaining > 0 && (
            <p className="mt-2 border-l-2 border-border-em pl-2 text-xs! leading-relaxed text-text">
              {t("overAiLimit", {
                total: selectedMedia.length,
                count: batch.length,
                rest: remaining,
              })}
            </p>
          )}
          {isQueuingManyMetadata && (
            <p className="text-xs! text-text-muted mt-2">{t("aiBusy")}</p>
          )}
          {!hasEnoughCredits && (
            <p className="text-xs! text-error mt-2">
              {t("insufficientCredits", {
                needed: creditsNeeded - creditsAvailable,
              })}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsGenerateSeoDialogOpen(false)}
          >
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!canGenerate}
            onClick={handleGenerateSeo}
          >
            {batch.length > 0
              ? t("generateSeoConfirm", { count: batch.length })
              : t("generateSeoTitle")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteManyMediaDialog({ open, onOpenChange }: BatchDialogProps) {
  const t = useTranslations("atelier.media.grid");
  const { deleteManyMedia } = useMedia();
  const { selectedMedia, unSelectAll } = useSelectMedia();
  // What is being deleted, held: the rows leave the selection while the request runs.
  const [deleting, setDeleting] = useState<Media[] | null>(null);
  const isDeleting = deleting !== null;
  // Counts only exist on the owner's atelier list, which is where this grid gets its media.
  const selected = deleting ?? selectedMedia;
  const isOverLimit = selected.length > MAX_MEDIA_DELETE_BATCH;
  const inPortfolios = selected.filter(
    (media) => (media.portfolios_count ?? 0) > 0,
  ).length;
  const inCollections = selected.filter(
    (media) => (media.collections_count ?? 0) > 0,
  ).length;
  const inUse = selected.filter(
    (media) =>
      (media.portfolios_count ?? 0) > 0 || (media.collections_count ?? 0) > 0,
  ).length;

  const handleOpenChange = (next: boolean) => {
    // Closing mid-request would hide the only sign that the delete is still running.
    if (isDeleting) return;
    onOpenChange(next);
  };

  const handleDelete = async () => {
    if (isOverLimit || !selected.length) return;
    setDeleting(selected);
    const result = await deleteManyMedia(selected);
    setDeleting(null);

    if (!result.data) {
      toast.error(result.errors?.[0] ?? t("deleteFailed"));
      return;
    }
    onOpenChange(false);
    unSelectAll();
    if (result.data.errors.length) {
      toast.error(
        t("deletePartialFailed", {
          failed: result.data.errors.length,
          total: selected.length,
        }),
      );
      return;
    }
    toast.success(t("deleteSuccess", { count: result.data.deleted.length }));
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-md z-100">
        <DialogHeader>
          <DialogTitle className="text-lg!">{t("deleteTitle")}</DialogTitle>
          <DialogDescription className="text-sm!">
            {t("deleteDescription", { count: selected.length })}
          </DialogDescription>
        </DialogHeader>
        <div className="px-6 py-3 bg-fg-2/50 space-y-2 text-sm!">
          {inUse > 0 && (
            <p className="text-error">
              {t("deleteInUse", {
                count: inUse,
                portfolios: inPortfolios,
                collections: inCollections,
              })}
            </p>
          )}
          <p className="text-text-muted">{t("deleteIrreversible")}</p>
          {isOverLimit && (
            <p className="text-xs! text-error">
              {t("overDeleteLimit", {
                max: MAX_MEDIA_DELETE_BATCH,
                excess: selected.length - MAX_MEDIA_DELETE_BATCH,
              })}
            </p>
          )}
        </div>
        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={isDeleting}
            onClick={() => handleOpenChange(false)}
          >
            {t("cancel")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={isOverLimit || isDeleting}
            onClick={handleDelete}
          >
            {isDeleting
              ? t("deleting")
              : t("deleteConfirm", { count: selected.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type BatchDialog = "metadata" | "edit" | "delete";

export function BatchMediaActionsMenu({
  onMove,
  triggerClassName,
}: {
  /** Offers "Move": only the library has folders, so its selection bar passes this in. */
  onMove?: () => void;
  triggerClassName?: string;
}) {
  const t = useTranslations("atelier.media.grid");
  const { selectionCount } = useSelectMedia();
  const [openDialog, setOpenDialog] = useState<BatchDialog | null>(null);

  const dialogProps = (dialog: BatchDialog): BatchDialogProps => ({
    open: openDialog === dialog,
    onOpenChange: (next) => setOpenDialog(next ? dialog : null),
  });

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="default"
            size="sm"
            disabled={!selectionCount}
            className={cn(
              "group shrink-0 transition-colors duration-200",
              triggerClassName,
            )}
          >
            <span className="text-xs! font-medium whitespace-nowrap">
              {t("actions")}
            </span>
            <ChevronDown
              className="h-3.5 w-3.5 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-180"
              aria-hidden
            />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={6} className="min-w-44">
          <DropdownMenuItem
            className="min-h-11 text-xs"
            onSelect={() => setOpenDialog("edit")}
          >
            <Pencil aria-hidden />
            {t("editCount", { count: selectionCount })}
          </DropdownMenuItem>
          {onMove && (
            <DropdownMenuItem className="min-h-11 text-xs" onSelect={onMove}>
              <FolderInput aria-hidden />
              {t("moveCount", { count: selectionCount })}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            className="min-h-11 text-xs"
            onSelect={() => setOpenDialog("metadata")}
          >
            <Brain aria-hidden />
            {t("generateSeoCount", { count: selectionCount })}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="min-h-11 text-xs text-error"
            onSelect={() => setOpenDialog("delete")}
          >
            <Trash2 aria-hidden />
            {t("deleteCount", { count: selectionCount })}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <BatchEditMediaDialog {...dialogProps("edit")} />
      <GenerateManyMediaMetadataDialog {...dialogProps("metadata")} />
      <DeleteManyMediaDialog {...dialogProps("delete")} />
    </>
  );
}

/**
 * One list for both reads, so a realtime upsert moves a row from the processing section to the
 * library in place. Deduped because a row can finish between the two reads and come back from both.
 */
export const withProcessingFirst = (
  media: Media[],
  processingMedia: Media[],
) => {
  const libraryIds = new Set(media.map((m) => m.id));
  return [...processingMedia.filter((m) => !libraryIds.has(m.id)), ...media];
};

/**
 * A first upload the server is still working on: stored, but with no asset yet. A FAILED one
 * stays in the library, where its card explains the failure.
 */
export const isProcessingUpload = (media: Media) =>
  !media.completed_at && media.status !== "FAILED";

function ProcessingMediaTile({ media }: { media: Media }) {
  const t = useTranslations("atelier.media.grid");
  const tCard = useTranslations("atelier.media.card");
  const title = media.title || media.seo_filename || tCard("untitled");

  return (
    <li className="flex w-full min-w-0 flex-col gap-1" title={title}>
      <div className="flex aspect-square w-full items-center justify-center bg-fg-2 animate-pulse">
        <Spinner className="size-4 text-text-muted" aria-hidden />
      </div>
      <p className="truncate text-[11px]! text-text-muted">{title}</p>
      <span className="sr-only">{t("processingItem")}</span>
    </li>
  );
}

/**
 * Kept apart from the library and smaller than its cards: these have nothing to show or edit
 * yet, and each one moves into the library on its own once its notification lands.
 */
export function ProcessingMediaSection({ media }: { media: Media[] }) {
  const t = useTranslations("atelier.media.grid");

  return (
    <section
      aria-labelledby="processing-media-heading"
      aria-busy
      className="flex flex-col gap-4 border-b border-border pb-8 mb-2"
    >
      <div className="flex flex-col gap-1">
        <h2
          id="processing-media-heading"
          className="flex items-center gap-2 text-sm! font-medium text-text"
        >
          <Spinner className="size-3.5 text-text-muted" aria-hidden />
          {t("processingTitle")}
          <span className="text-text-muted font-normal">{media.length}</span>
        </h2>
        <p className="max-w-xl text-xs! leading-relaxed text-text-muted">
          {t("processingHint")}
        </p>
      </div>
      <ul className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-10 lg:grid-cols-12 gap-2.5 w-full">
        {media.map((item) => (
          <ProcessingMediaTile
            key={`media-processing-${item.id}`}
            media={item}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * Edits saved as drafts on several cards ("save later") are sent together from here: a floating
 * "Update N items" button and its confirmation.
 */
export function PendingUpdatesButton({ hidden = false }: { hidden?: boolean }) {
  const t = useTranslations("atelier.media.grid");
  const { mediaPendingToUpdate, handleUploadUpdates, isLoading } = useMedia();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const pendingCount = mediaPendingToUpdate.length;

  const handleConfirmUpdate = async () => {
    setIsDialogOpen(false);
    await handleUploadUpdates();
  };

  if (hidden) return null;

  return (
    <>
      {pendingCount > 0 && !isLoading && (
        <div className="fixed bottom-6 right-6 z-50">
          <Button
            onClick={() => setIsDialogOpen(true)}
            variant="primary"
            size="lg"
            className="shadow-lg hover:shadow-xl transition-shadow relative"
          >
            <Upload className="h-4 w-4" />
            <span>{t("updateItems", { count: pendingCount })}</span>
            <span className="absolute -top-2 -right-2 bg-red-500 text-white text-xs font-bold h-5 w-5 flex items-center justify-center">
              {pendingCount}
            </span>
          </Button>
        </div>
      )}

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-md max-h-[300px]">
          <DialogHeader>
            <DialogTitle>{t("confirmUpdatesTitle")}</DialogTitle>
            <DialogDescription>
              {t("confirmUpdatesDescription", { count: pendingCount })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size={"sm"}
              className=""
              onClick={() => setIsDialogOpen(false)}
            >
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                await handleConfirmUpdate();
              }}
            >
              {t("updateAll")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
