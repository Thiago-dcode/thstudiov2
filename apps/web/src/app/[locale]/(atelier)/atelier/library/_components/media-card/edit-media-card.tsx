"use client";

import type { Media } from "@repo/common-lib/types/media";
import { MediaTypeBadge } from "@repo/ui/components/custom/media-type-badge";
import { Button } from "@repo/ui/components/shadcn/button";
import { DrawerTrigger } from "@repo/ui/components/shadcn/drawer";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { cn } from "@repo/ui/lib/utils";
import { Check, Maximize2, Pencil, Upload } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import {
  canExpandMedia,
  ExpandMediaDialog,
} from "@/modules/media/components/expand-media-dialog";
import { FailedMediaOverlay } from "@/modules/media/components/failed-media-overlay";
import {
  EditMediaProvider,
  useEditMedia,
} from "@/modules/media/components/media-editor/edit-media.provider";
import { EditMediaDrawer } from "@/modules/media/components/media-editor/edit-media-drawer";
import { useSelectMedia } from "@/modules/media/providers/select-media.provider";
import { MediaStatusIcons } from "./media-status-icons";

type MediaCardProps = {
  media: Media;
  username: string;
  /** Square, cropped tile with a one-line caption: the library grid's dense layout. */
  compact?: boolean;
};

/** A library tile with its editor: the tile and the drawer both read `useEditMedia`. */
export function EditMediaCard({
  media,
  username,
  compact = false,
}: MediaCardProps) {
  return (
    <EditMediaProvider media={media} username={username}>
      <EditMediaCardTile media={media} username={username} compact={compact} />
    </EditMediaProvider>
  );
}

function EditMediaCardTile({
  media,
  username,
  compact = false,
}: MediaCardProps) {
  const { isSelectable, isSelected, toggleOne, selectionCount } =
    useSelectMedia();
  const selectable = isSelectable(media.id);
  const selected = isSelected(media.id);
  const t = useTranslations("atelier.media.card");
  // One block shared with the search filter, so a card and its filter chip always read the same.
  const tMedia = useTranslations("atelier.media");
  const tCommon = useTranslations("atelier.common");
  const [isExpandOpen, setIsExpandOpen] = useState(false);
  // The saved state, the draft and every drawer flow; the tile reads what it shows from here.
  const {
    savedMedia,
    isPending,
    pendingCover,
    hasUnsavedChanges,
    currentMediaUpload,
    handleUpdate,
    formattedDate,
    setDrawerOpen,
  } = useEditMedia();
  // Closing the expand preview can ghost-click whatever sits under the overlay — the tile
  // itself (re-opening the preview) or the pen (opening the editor).
  const suppressTileClickRef = useRef(false);
  const searchParams = useSearchParams();

  useEffect(() => {
    const mediaParam = searchParams.get("m");
    if (mediaParam && mediaParam === media.public_id) {
      setDrawerOpen(true);
    }
  }, [searchParams, media.public_id]);

  const handleDrawerOpenChange = (open: boolean) => {
    if (open && suppressTileClickRef.current) {
      return;
    }
    setDrawerOpen(open);
  };

  const handleExpandOpenChange = (open: boolean) => {
    setIsExpandOpen(open);
    if (open) return;
    // Dismissing the preview overlay can deliver a click to the tile underneath.
    suppressTileClickRef.current = true;
    window.setTimeout(() => {
      suppressTileClickRef.current = false;
    }, 100);
  };

  const canExpand = canExpandMedia(savedMedia);

  const tShape = useTranslations("atelier.media.search.shape");

  // A card click selects and never previews: the expand icon does that. Media that cannot be
  // selected (still processing, or FAILED) opens the drawer, so the tile is never a dead click.
  const handleTileClick = (range = false) => {
    if (isPending || suppressTileClickRef.current) return;
    if (selectable) {
      toggleOne(media.id, { range });
      return;
    }
    setDrawerOpen(true);
  };

  const mediaAlt =
    savedMedia.seo_alt || savedMedia.title || t("altFallback", { username });

  return (
    <EditMediaDrawer onOpenChange={handleDrawerOpenChange}>
      <div
        className={cn(
          "group/card relative border transition-shadow",
          savedMedia.status === "FAILED"
            ? "border-error/40"
            : "border-black/10",
          compact && "border-transparent",
          selected && "border-accent ring-2 ring-accent",
        )}
      >
        {selectable && (
          // A sibling of the tile: it toggles without opening anything, and it is a real checkbox
          // for keyboards and screen readers. Shown on hover/focus, or always once selecting.
          <label
            className={cn(
              "absolute top-1 left-1 z-30 flex size-9 cursor-pointer items-center justify-center transition-opacity",
              selectionCount > 0
                ? "opacity-100"
                : "opacity-0 group-hover/card:opacity-100 focus-within:opacity-100",
            )}
          >
            <input
              type="checkbox"
              className="peer sr-only"
              checked={selected}
              aria-label={t("selectMedia", {
                title:
                  savedMedia.title || savedMedia.seo_filename || t("untitled"),
              })}
              onChange={() => {}}
              onClick={(e) => {
                e.stopPropagation();
                toggleOne(media.id, { range: e.shiftKey });
              }}
            />
            <span
              aria-hidden
              className={cn(
                "flex size-5 items-center justify-center border-2 shadow-sm transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
                selected
                  ? "border-accent bg-accent text-white"
                  : "border-white bg-black/30 text-transparent",
              )}
            >
              <Check className="size-3.5" strokeWidth={3} />
            </span>
          </label>
        )}
        {/* A draft left behind when the drawer was closed can be saved straight from the tile. */}
        {hasUnsavedChanges && !isPending && !currentMediaUpload?.error ? (
          <Button
            onClick={(e) => {
              e.stopPropagation();
              handleUpdate();
            }}
            variant="secondary"
            size="icon"
            aria-label={t("saveChanges")}
            className={cn(
              "absolute z-20 shadow-md",
              selectable ? "top-2 left-11" : "top-2 left-2",
            )}
          >
            <Upload className="h-4 w-4" />
          </Button>
        ) : null}
        {/* The tile selects; the corner icons open the editor and the full-size preview.
            A div rather than an <article>: the whole tile is now one button, and an
            interactive role on a non-interactive element is neither valid nor lintable. */}
        <div
          className={cn(
            "group flex flex-col",
            compact ? "gap-1" : "p-2",
            isPending ? "cursor-not-allowed opacity-60" : "cursor-pointer",
          )}
          role="button"
          tabIndex={isPending ? -1 : 0}
          aria-label={
            selectable
              ? t("selectMedia", {
                  title:
                    savedMedia.title ||
                    savedMedia.seo_filename ||
                    t("untitled"),
                })
              : savedMedia.status === "FAILED"
                ? savedMedia.failed_reason || t("failedAria")
                : t("editMedia")
          }
          aria-pressed={selectable ? selected : undefined}
          onClick={(e) => handleTileClick(e.shiftKey)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            handleTileClick(e.shiftKey);
          }}
        >
          {/* Image Section - Floating */}
          <div
            className={cn(
              "relative aspect-square flex items-center justify-center overflow-hidden",
              compact ? "bg-fg-2" : "mb-2",
            )}
          >
            {savedMedia.thumbnail ? (
              <img
                src={savedMedia.thumbnail}
                alt={mediaAlt}
                className={cn(
                  "w-full h-full group-hover:scale-105 transition-transform duration-200",
                  compact ? "object-cover" : "object-contain",
                  savedMedia.status === "FAILED" && "opacity-40",
                )}
              />
            ) : (
              <div className="flex items-center justify-center text-text-muted text-xs bg-fg-2 w-full h-full">
                {t("noPreview")}
              </div>
            )}
            {savedMedia.status === "FAILED" && (
              <FailedMediaOverlay reason={savedMedia.failed_reason} />
            )}
            {compact && savedMedia.shape && (
              <span className="pointer-events-none absolute right-2 bottom-2 z-10 bg-black/60 px-1.5 py-0.5 text-[10px] font-medium leading-none tracking-wide text-white/90 backdrop-blur-sm">
                {tShape(savedMedia.shape)}
              </span>
            )}
            {/* Stated on every card, not just animations: the atelier is where a mixed
                  library gets managed, and the tile itself only ever shows a still poster. */}
            <MediaTypeBadge
              mediaType={savedMedia.media_type}
              label={
                savedMedia.media_type
                  ? tMedia(`mediaType.${savedMedia.media_type}`)
                  : undefined
              }
              showForAllTypes
            />
            {/* Loading Overlay */}
            {(isPending || pendingCover) && (
              <div className="absolute inset-0 flex items-center justify-center bg-black/50 z-10">
                <Spinner className="size-12 text-white" />
              </div>
            )}
          </div>

          {/* Title and Date - Stacked at Bottom */}
          <div className={cn("flex flex-col", compact && "min-w-0 px-0.5")}>
            <h3
              className={cn(
                "font-medium text-text line-clamp-1",
                compact ? "text-[11px]!" : "text-sm!",
              )}
              title={
                compact
                  ? savedMedia.title || savedMedia.seo_filename || undefined
                  : undefined
              }
            >
              {savedMedia.title || savedMedia.seo_filename || t("untitled")}
            </h3>
            {savedMedia.status === "FAILED" ? (
              <p className="text-[10px]! text-error">{t("failed")}</p>
            ) : formattedDate && !compact ? (
              <p className="text-[10px]! text-text-muted">{formattedDate}</p>
            ) : null}
          </div>
        </div>
        {/* A sibling of the tile, like the pen: nested, a tap meant for an icon's popup would
            also open the preview. */}
        <MediaStatusIcons
          media={savedMedia}
          className={compact ? "-ml-1" : "-mt-1 px-1 pb-1.5"}
        />
        {/* Sibling of the tile, not a child: nested, one click would fire both the preview and
            the drawer. `top-4 right-4` keeps it inset from the image (tile `p-2`). */}
        {/* Editing and previewing stay available while selecting: a card click only toggles. */}
        {!isPending && (
          <DrawerTrigger asChild>
            <button
              type="button"
              aria-label={t("editMedia")}
              className={cn(
                "absolute z-20 flex cursor-pointer items-center justify-center bg-black/50 p-1.5 text-white transition-colors duration-200 hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none",
                compact ? "top-1.5 right-1.5" : "top-4 right-4",
              )}
            >
              <Pencil className="size-3.5" />
            </button>
          </DrawerTrigger>
        )}
        {/* Preview sits under the pencil. Its own button, so it never toggles the selection. */}
        {!isPending && canExpand && (
          <button
            type="button"
            onClick={() => setIsExpandOpen(true)}
            aria-label={tCommon("expandMedia")}
            className={cn(
              "absolute z-20 flex cursor-pointer items-center justify-center bg-black/50 p-1.5 text-white transition-colors duration-200 hover:bg-black/70 focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none",
              compact ? "top-9 right-1.5" : "top-13 right-4",
            )}
          >
            <Maximize2 className="size-3.5" />
          </button>
        )}
        {/* Triggerless: opened by the expand icon above. */}
        <ExpandMediaDialog
          media={savedMedia}
          alt={mediaAlt}
          open={isExpandOpen}
          onOpenChange={handleExpandOpenChange}
        />
      </div>
    </EditMediaDrawer>
  );
}
