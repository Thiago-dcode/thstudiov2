"use client";

import { MAX_MEDIA_UPLOAD_FILES } from "@repo/common-lib/constants/limits";
import type { CreateMediaInputWithFile } from "@repo/common-lib/types/media";
import { MediaHelper } from "@repo/common-lib/utils/media";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/shadcn/dialog";
import { useInputFile } from "@repo/ui/contexts/file.provider";
import { FolderOpen, Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { useSession } from "@/lib/providers/session.provider";
import { useMedia } from "@/modules/media/providers/media.provider";
import { useUserMetrics } from "@/modules/users/providers/user-metrics.provider";
import { creditsSpentBy } from "./staged-media.utils";
import { StagedMediaGrid } from "./staged-media-grid";
import { useFolderPath, useUploadFolder } from "./upload-folder";
import { UploadSettingsPanel } from "./upload-settings-panel";

export function CreateMediaDialog({
  openFromQuery = false,
}: {
  /** When true, `?open=1` opens this dialog (and clears the query). */
  openFromQuery?: boolean;
}) {
  const t = useTranslations("atelier.media.upload");
  const router = useRouter();
  const searchParams = useSearchParams();
  const openParam = searchParams.get("open");
  const [open, setOpen] = useState(false);
  const {
    handleUploadInserts,
    handleRemoveCompleted,
    addMediaUploads,
    mediaStagedToCreate,
  } = useMedia();
  const { files } = useInputFile();
  const { session } = useSession();
  const { metrics, aiCreditsInfo } = useUserMetrics();
  const uploadFolder = useUploadFolder();
  // Where the files really go: the staged files' common folder (they can be changed, or have been
  // staged in another folder), else the open one. Mixed folders say so.
  const stagedFolders = new Set(
    mediaStagedToCreate.map((m) => m.input.folder_public_id),
  );
  const destination =
    stagedFolders.size === 0
      ? uploadFolder?.defaultFolderPublicId
      : stagedFolders.size === 1
        ? [...stagedFolders][0]
        : null;
  const destinationPath = useFolderPath(destination);

  const storageUsed = metrics?.extra_data.storage_used_mb ?? 0;
  const storageLimit = metrics?.active_plan.storage_limit_mb ?? 0;
  const isStorageFull = storageLimit > 0 && storageUsed >= storageLimit;
  const hasStagedMedia = mediaStagedToCreate.length > 0;

  const addedFilesRef = useRef(new Set<File>());

  // While the dialog is open, a file dropped anywhere outside the media pane (header, settings
  // panel, or the backdrop around the dialog) would be opened by the browser, navigating away
  // and losing every staged file. The pane handles its own drops first; this only swallows the
  // rest. Window-level, so the backdrop (outside the dialog's DOM) is covered too.
  useEffect(() => {
    if (!open) return;
    const swallow = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    window.addEventListener("dragover", swallow);
    window.addEventListener("drop", swallow);
    return () => {
      window.removeEventListener("dragover", swallow);
      window.removeEventListener("drop", swallow);
    };
  }, [open]);

  useEffect(() => {
    if (!openFromQuery || openParam !== "1") return;
    setOpen(true);
    router.replace("/atelier/library");
  }, [openFromQuery, openParam, router]);

  // Previews are minted here rather than taken from `usePreviewUrls`, because a preview outlives
  // the selection that produced it: once a file is handed to the provider its card stays on screen
  // while it uploads, and picking a second batch replaces `files` — which had `usePreviewUrls`
  // revoke the first batch's URLs out from under the cards still rendering them. The provider is
  // now the sole owner and revokes in `removeMediaUpload` / `handleRemoveCompleted`.
  useEffect(() => {
    if (!files?.length || !session) return;

    const newMediaUploads: (CreateMediaInputWithFile & {
      previewUrl?: string;
    })[] = [];

    // The AI SEO checkbox only patches files that already exist. When "add more" appends a
    // second batch, inherit the same on/off intent (and the same credit budget) so new cards
    // are not silently excluded from metadata generation.
    const metadataEnabled = mediaStagedToCreate.some(
      (m) => m.input.generate_metadata,
    );
    let spent = creditsSpentBy(mediaStagedToCreate, aiCreditsInfo);

    for (const file of Array.from(files)) {
      if (addedFilesRef.current.has(file)) continue;
      addedFilesRef.current.add(file);

      let generate_metadata = false;
      if (metadataEnabled && aiCreditsInfo.hasCredits) {
        const cost = aiCreditsInfo.costFor(
          MediaHelper.getMediaTypeFromMimeType(file.type),
        );
        if (spent + cost <= aiCreditsInfo.remaining) {
          spent += cost;
          generate_metadata = true;
        }
      }

      newMediaUploads.push({
        file,
        previewUrl: URL.createObjectURL(file),
        user_id: session.id,
        generate_metadata,
        // The folder the library has open: the user changes it in the settings, or per file.
        folder_public_id: uploadFolder?.defaultFolderPublicId,
      });
    }

    if (newMediaUploads.length > 0) {
      addMediaUploads(newMediaUploads);
    }
  }, [
    files,
    session,
    addMediaUploads,
    mediaStagedToCreate,
    aiCreditsInfo,
    uploadFolder?.defaultFolderPublicId,
  ]);

  if (!session) return null;

  if (isStorageFull) {
    return (
      <Button
        className="p-2 text-sm!"
        variant="default"
        size="default"
        disabled
        title={t("storageFullTitle", {
          used: (storageUsed / 1024).toFixed(1),
          limit: (storageLimit / 1024).toFixed(1),
        })}
      >
        <Plus className="h-4 w-4" />
        {t("createMedia")}
      </Button>
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button className="text-xs! " variant="default" size="sm">
          <Plus className="h-4 w-4" />
          {t("upload")}
        </Button>
      </DialogTrigger>
      <DialogContent className="z-100 flex h-full max-h-[98vh] w-full max-w-[100vw] flex-col justify-between p-0 phone-lg:max-w-2xl tablet:max-w-3xl tablet-lg:max-w-[calc(100vw-4rem)] desktop-lg:max-w-[112rem] [&>button]:hidden">
        <DialogHeader className="shrink-0 border-b px-4 pb-3 pt-4 tablet:px-6 tablet:pb-4 tablet:pt-6">
          <DialogTitle className="text-sm!">{t("createNewMedia")}</DialogTitle>
          <DialogDescription className="text-xs!">
            {t("uploadUpToImages", { max: MAX_MEDIA_UPLOAD_FILES })}
            {(destinationPath || destination === null) && (
              <span className="mt-1 flex items-center gap-1.5 font-medium text-text">
                <FolderOpen aria-hidden className="size-3.5 shrink-0" />
                {destinationPath
                  ? t("uploadingTo", { folder: destinationPath })
                  : t("folderMixed")}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        {/* Media left, settings right, from `tablet-lg` up. The grid comes first in the DOM so
            desktop tab order follows the columns left to right; `order-first` is what keeps the
            settings above the files on phones. On phones this stacked body is the scroll area:
            the footer below stays pinned and never sits on top of the settings. */}
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain tablet-lg:flex-row tablet-lg:overflow-hidden">
          {/* Phones: never shorter than its content (default min-height), so every card is shown
              and the body scrolls; it grows to fill any spare height so no blank band is left above
              the footer. From `tablet-lg` it fills the left column and the list scrolls inside. */}
          <section className="flex shrink-0 flex-1 flex-col p-4 tablet-lg:min-h-0 tablet-lg:p-6">
            <StagedMediaGrid />
          </section>

          {hasStagedMedia && (
            <aside className="order-first shrink-0 px-4 pt-4 tablet-lg:order-none tablet-lg:w-80 laptop:w-96 desktop:w-[26rem] tablet-lg:overflow-y-auto tablet-lg:border-l tablet-lg:border-border tablet-lg:px-6 tablet-lg:py-6">
              <UploadSettingsPanel />
            </aside>
          )}
        </div>

        {/* Pinned under the body. Two equal-height touch targets on phones (44px); the primary
            fills the row and close keeps its natural width so neither can push the other out. */}
        <DialogFooter className="shrink-0 flex-row gap-2 border-t p-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {/* Driven by what is actually stageable, not by `files` — that only tracks the last
              selection, so the button lingered after every card had been removed or sent and did
              nothing when clicked. */}
          {hasStagedMedia ? (
            <Button
              onClick={async () => {
                setOpen(false);
                await handleUploadInserts();
              }}
              variant={"primary"}
              className="min-h-11 w-full min-w-0 truncate tablet:min-h-9"
            >
              {t("uploadButton", { count: mediaStagedToCreate.length })}
            </Button>
          ) : null}
          <DialogClose asChild>
            <Button
              onClick={() => {
                handleRemoveCompleted();
                setOpen(false);
              }}
              variant="destructive"
              size={"sm"}
              className="min-h-11 w-full max-w-32 tablet:min-h-9"
            >
              {t("close")}
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
