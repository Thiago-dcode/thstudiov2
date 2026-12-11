"use client";

import {
  MAX_IMAGE_UPLOAD_MB,
  MAX_VIDEO_UPLOAD_MB,
} from "@repo/common-lib/constants/limits";
import {
  dropFilesIntoInput,
  FileInput,
  useDragEndReset,
} from "@repo/ui/components/custom/file-input";
import { useInputFile } from "@repo/ui/contexts/file.provider";
import { ImagePlus, Loader2, MousePointerClick } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type DragEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useMedia } from "@/modules/media/providers/media.provider";
import { MAX_FILES } from "./staged-media.utils";
import { StagedMediaCard } from "./staged-media-card";
import { StagedMediaDetailsDialog } from "./staged-media-details-dialog";
import { UploadingIndicator } from "./uploading-indicator";

/**
 * The files themselves: the grid of staged cards, the errors the last pick produced, and the
 * dropzone that adds more. Fills the left pane from `tablet-lg` up and the full width below it.
 */
export function StagedMediaGrid({
  isPreparing = false,
}: {
  /** The picked files are still being fingerprinted: the inputs are locked and say so. */
  isPreparing?: boolean;
}) {
  const t = useTranslations("atelier.media.upload");
  const tRoot = useTranslations();
  const [selectedUniqueId, setSelectedUniqueId] = useState<number | null>(null);
  // The whole pane takes drops, not just the dropzone: once cards fill it, the "add more" strip is
  // a small target, and a file dropped a few pixels off it used to be opened by the browser.
  const inputRef = useRef<HTMLInputElement>(null);
  const internalDrag = useRef(false);
  const [isPaneDragging, setIsPaneDragging] = useState(false);
  const {
    mediaPendingToCreate,
    mediaStagedToCreate,
    removeMediaUpload,
    setReplaceIfDuplicated,
  } = useMedia();
  const {
    files,
    setFiles,
    errors: fileErrors,
    maxFileSizeBytes,
    maxFiles = MAX_FILES,
  } = useInputFile();

  const currentCount = files?.length ?? 0;
  const remaining = Math.max(0, maxFiles - currentCount);
  const isMaxReached = remaining === 0;
  // Slots taken by files still uploading or processing (see `useUploadSlots`).
  const inFlight = MAX_FILES - maxFiles;
  const uploadingCount = useMemo(
    () => mediaPendingToCreate.filter((m) => m.pending).length,
    [mediaPendingToCreate],
  );

  // Resolved from live state rather than held in state: a file that is removed or sent while
  // its dialog is open drops out of the list, and the dialog closes with it.
  const selectedIndex = mediaStagedToCreate.findIndex(
    (m) => m.unique_id === selectedUniqueId,
  );
  const selectedMedia =
    selectedIndex === -1 ? null : (mediaStagedToCreate[selectedIndex] ?? null);

  // Only files coming from outside the page. Dragging one of the page's own images (a staged
  // preview) can carry the "Files" type in Chromium, and must not open the overlay or re-add it.
  const isFileDrag = (e: DragEvent) =>
    !internalDrag.current &&
    Array.from(e.dataTransfer?.types ?? []).includes("Files");

  const resetPaneDrag = useCallback(() => setIsPaneDragging(false), []);
  // Backstop: any drag that ends anywhere (dropped elsewhere, Esc, left the window) clears it.
  useDragEndReset(resetPaneDrag);
  useEffect(() => {
    const start = () => {
      internalDrag.current = true;
    };
    const end = () => {
      internalDrag.current = false;
    };
    window.addEventListener("dragstart", start);
    window.addEventListener("dragend", end);
    return () => {
      window.removeEventListener("dragstart", start);
      window.removeEventListener("dragend", end);
    };
  }, []);

  const paneDragHandlers = {
    onDragEnter: (e: DragEvent<HTMLDivElement>) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      setIsPaneDragging(true);
    },
    onDragOver: (e: DragEvent<HTMLDivElement>) => {
      if (!isFileDrag(e)) return;
      e.preventDefault();
      // Always accept, even when full: the drop handler then says why nothing was added (a
      // refused drop never fires `drop`, so the user got no feedback at all).
      e.dataTransfer.dropEffect = "copy";
    },
    // No enter/leave counter: the cards can change under the pointer and swallow a `dragleave`.
    // Only hide when the pointer really left the pane (Safari reports no `relatedTarget`; the
    // next `dragenter` on a child turns it straight back on).
    onDragLeave: (e: DragEvent<HTMLDivElement>) => {
      if (!isFileDrag(e)) return;
      const next = e.relatedTarget as Node | null;
      if (next && e.currentTarget.contains(next)) return;
      setIsPaneDragging(false);
    },
    // Drops on the dropzone itself are handled by `FileInput` (which marks them handled); this
    // only clears the overlay for those, and adds the files for drops anywhere else on the pane.
    onDrop: (e: DragEvent<HTMLDivElement>) => {
      if (!isFileDrag(e)) return;
      setIsPaneDragging(false);
      if (e.isDefaultPrevented()) return;
      e.preventDefault();
      // A full input is disabled and takes no drop: the provider still gets it, to say why.
      if (isMaxReached) {
        setFiles(e.dataTransfer.files);
        return;
      }
      dropFilesIntoInput(inputRef.current, e.dataTransfer.files);
    },
  };

  // Shown over the pane while files are dragged anywhere on it.
  const dropOverlay = isPaneDragging ? (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 border-2 border-dashed border-text bg-bg/85 backdrop-blur-xs"
    >
      <ImagePlus className="size-8 text-text" />
      <p className="text-sm! font-medium text-text">
        {!isMaxReached
          ? t("dropOverlayTitle")
          : inFlight > 0
            ? t("uploadsFull", { uploading: inFlight })
            : t("dropOverlayFull", { max: MAX_FILES })}
      </p>
      {!isMaxReached ? (
        <p className="text-xs! text-text-muted">
          {t("dropzoneRemaining", { remaining })}
        </p>
      ) : null}
    </div>
  ) : null;

  // The provider keeps the valid files of a mixed selection and reports the rest, so name every
  // file that was left out and why — otherwise it just silently goes missing from the grid.
  const messages = useMemo(() => {
    const errors = fileErrors ?? [];
    // Duplicates share one line, however many there are: "a.jpg, b.jpg are already in this upload."
    const duplicates = errors.flatMap((e) =>
      e.code === "duplicate" ? [e.fileName] : [],
    );
    const list = errors.flatMap(
      ({ code, fileName, limitBytes, remaining = 0 }) => {
        if (code === "duplicate") return [];
        if (code === "too_many")
          return t("maxFilesError", { max: MAX_FILES, remaining });
        if (code === "total_too_large") {
          return t("totalTooLargeError", {
            name: fileName,
            gb: Math.floor((limitBytes ?? 0) / 1024 ** 3),
          });
        }
        if (code === "invalid_type") {
          return tRoot("validation.file.invalidType", { field: fileName });
        }
        return tRoot("validation.file.tooLarge", {
          field: fileName,
          // The cap is per-file (video is allowed far more than an image), so it comes off
          // the error rather than off a single provider-level number.
          mb: Math.floor((limitBytes ?? maxFileSizeBytes ?? 0) / (1024 * 1024)),
        });
      },
    );
    if (duplicates.length) {
      list.push(
        t("alreadyStagedError", {
          names: duplicates.join(", "),
          count: duplicates.length,
        }),
      );
    }
    return list;
  }, [fileErrors, maxFileSizeBytes, t, tRoot]);

  const errorList = messages.length ? (
    <div role="alert" className="space-y-0.5">
      {messages.map((message) => (
        <p key={message} className="text-sm! text-error">
          {message}
        </p>
      ))}
    </div>
  ) : null;

  const inFlightNotice =
    inFlight > 0 ? (
      <p role="status" className="text-sm! text-text-muted">
        {remaining > 0
          ? t("uploadsInProgress", { uploading: inFlight, remaining })
          : t("uploadsFull", { uploading: inFlight })}
      </p>
    ) : null;

  // Stands in for the dropzone's label while the picked files are being prepared.
  const preparingLabel = (
    <p
      role="status"
      className="flex items-center justify-center gap-2 text-sm! font-medium text-text"
    >
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {t("preparingFiles")}
    </p>
  );

  // By cards, not files: picked files have no card until they are prepared.
  if (mediaStagedToCreate.length === 0) {
    return (
      <div
        className="relative flex h-full min-h-0 flex-col gap-2"
        {...paneDragHandlers}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm! text-text-muted">
            {t("filesCount", { count: currentCount, max: maxFiles })}
          </span>
          <UploadingIndicator count={uploadingCount} />
        </div>
        {inFlightNotice}
        {errorList}
        <div className="min-h-0 flex-1">
          <FileInput
            ref={inputRef}
            multiple
            className="h-full [&>div]:h-full [&_label]:h-full [&_label]:min-h-0"
            disabled={isPreparing}
            labelContent={
              isPreparing ? (
                preparingLabel
              ) : (
                <>
                  <p className="text-sm! font-medium text-text">
                    {t("dropzoneTitle")}
                  </p>
                  <p className="mt-1 text-xs! text-text-muted">
                    {t("dropzoneHint")}
                  </p>
                  <p className="mt-3 text-xs! text-text-muted">
                    {t("dropzoneFormats", {
                      imageMb: MAX_IMAGE_UPLOAD_MB,
                      videoMb: MAX_VIDEO_UPLOAD_MB,
                    })}
                  </p>
                </>
              )
            }
            dragLabelContent={
              <p className="text-sm! font-medium text-text">
                {t("dropOverlayTitle")}
              </p>
            }
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className="relative flex h-full min-h-0 flex-col gap-4"
      {...paneDragHandlers}
    >
      {dropOverlay}
      <span className="flex items-center gap-1.5 text-xs text-text-muted">
        <MousePointerClick className="size-3.5 shrink-0" aria-hidden />
        {t("gridHint")}
      </span>
      {/* Phones: natural height, the dialog body scrolls. A scroll box here has a content minimum
          of 0 and was squeezed to a sliver by the settings panel above it. */}
      <div className="flex-1 tablet-lg:min-h-0 tablet-lg:overflow-y-auto">
        <div className="grid grid-cols-2 gap-4 tablet-lg:grid-cols-3 laptop:grid-cols-4 desktop:grid-cols-5 desktop-lg:grid-cols-6">
          {mediaStagedToCreate.map((media, index) => (
            <div key={media.unique_id} className="relative">
              {/* Inert while staging: no pointer, focus or keyboard reaches the card under the overlay. */}
              <div inert={media.stagedPending}>
                <StagedMediaCard
                  media={media}
                  index={index}
                  onOpenDetails={setSelectedUniqueId}
                  onRemove={removeMediaUpload}
                  onReplaceChange={setReplaceIfDuplicated}
                />
              </div>
              {media.stagedPending && (
                <div
                  role="status"
                  aria-label={t("preparingFiles")}
                  className="absolute inset-0 z-10 flex items-center justify-center bg-bg/70 backdrop-blur-xs"
                >
                  <Loader2
                    className="size-6 animate-spin text-text"
                    aria-hidden
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {inFlightNotice}
      {errorList}

      <FileInput
        ref={inputRef}
        multiple
        disabled={isPreparing}
        className="min-h-0 gap-0.5 py-2 [&_svg]:h-4 [&_svg]:w-4"
        labelContent={
          isPreparing ? (
            preparingLabel
          ) : (
            <>
              <p className="text-sm! font-medium text-text">
                {t("dropzoneAddMore")}
              </p>
              <p className="text-xs! text-text-muted">
                {t("dropzoneRemaining", { remaining })}
              </p>
            </>
          )
        }
        dragLabelContent={
          <p className="text-sm! font-medium text-text">
            {t("dropOverlayTitle")}
          </p>
        }
      />

      <StagedMediaDetailsDialog
        media={selectedMedia}
        index={selectedIndex === -1 ? 0 : selectedIndex}
        onOpenChange={(open) => {
          if (!open) setSelectedUniqueId(null);
        }}
      />
    </div>
  );
}
