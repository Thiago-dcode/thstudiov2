"use client";

import { ALLOWED_FILE_TYPES } from "@repo/common-lib/constants/limits";
import { MediaHelper } from "@repo/common-lib/utils/media";
import { FileInputProvider } from "@repo/ui/contexts/file.provider";
import { ImageOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { useUploadSlots } from "@/modules/media/hooks/use-upload-slots";
import { useSelectMedia } from "@/modules/media/providers/select-media.provider";
import { CreateMediaDialog } from "../create-media/create-media-dialog";
import { MAX_TOTAL_FILES_SIZE_BYTES } from "../create-media/staged-media.utils";
import { UploadFolderProvider } from "../create-media/upload-folder";
import { EditMediaCard } from "../media-card/edit-media-card";
import { useLibrary } from "./library";
import {
  isProcessingUpload,
  PendingUpdatesButton,
  ProcessingMediaSection,
} from "./library-media-actions";

/**
 * The open folder's own media, live: uploads still processing sit apart on
 * top, and realtime notifications update, add or remove cards in place (a card being saved or
 * regenerated shows its own progress). A card click selects (Shift selects the range since the last
 * one); the pencil opens the editor and the expand icon the preview.
 */
export function LibraryMediaGrid() {
  const t = useTranslations("atelier.library");
  const tGrid = useTranslations("atelier.media.grid");
  const {
    folder,
    liveMedia,
    hasActiveFilters,
    username,
    allFolders,
    totalFoldersMedia,
  } = useLibrary();
  const { slots, onUploadDialogOpenChange } = useUploadSlots();
  const { selectionCount } = useSelectMedia();

  const processingUploads = liveMedia.filter(isProcessingUpload);
  const libraryMedia = liveMedia.filter((m) => !isProcessingUpload(m));
  const totalMedia = totalFoldersMedia + libraryMedia.length;

  return (
    <section aria-labelledby="library-media" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2
          id="library-media"
          className="text-xs! font-medium! uppercase tracking-wide text-text-muted"
        >
          {t("media")}
        </h2>
        <FileInputProvider
          allowedMimeTypes={ALLOWED_FILE_TYPES}
          maxFiles={slots}
          maxTotalFilesSizeBytes={MAX_TOTAL_FILES_SIZE_BYTES}
          maxFileSizeBytesFor={(file) => MediaHelper.maxUploadBytes(file.type)}
        >
          {/* Uploads default to the open folder; the dialog shows it and lets the user change it. */}
          <UploadFolderProvider
            folders={allFolders}
            defaultFolderPublicId={folder.public_id}
          >
            <CreateMediaDialog
              openFromQuery
              onOpenChange={onUploadDialogOpenChange}
            />
          </UploadFolderProvider>
        </FileInputProvider>
      </div>

      {processingUploads.length > 0 && (
        <ProcessingMediaSection media={processingUploads} />
      )}

      {totalMedia === 0 ? (
        processingUploads.length > 0 ? null : (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-text-muted">
            <ImageOff aria-hidden className="size-10 stroke-[1.5]" />
            <p className="text-sm!">
              {hasActiveFilters ? tGrid("noMediaFiltered") : t("emptyFolder")}
            </p>
          </div>
        )
      ) : (
        <ul className="grid w-full grid-cols-3 gap-x-1.5 gap-y-3 phone-lg:grid-cols-4 tablet:grid-cols-5 tablet-lg:grid-cols-6 laptop:grid-cols-8 desktop:grid-cols-10">
          {libraryMedia.map((item) => (
            <li key={item.public_id}>
              <EditMediaCard media={item} username={username} compact />
            </li>
          ))}
        </ul>
      )}

      {/* The selection bar takes the bottom of the screen while something is selected. */}
      <PendingUpdatesButton hidden={selectionCount > 0} />
    </section>
  );
}
