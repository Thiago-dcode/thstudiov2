"use client";

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  MAX_COLUMN_BASE_COLUMNS,
  MIN_COLUMN_BASE_COLUMNS,
} from "@repo/common-lib/constants/limits";
import type { PortfolioLayout } from "@repo/common-lib/types/layout";
import type {
  MediaPortfolioItem,
  PortfolioItem,
} from "@repo/common-lib/types/portfolio";
import { aspectRatioToCss } from "@repo/common-lib/utils/aspect-ratio";
import { CollectionStackCard } from "@repo/ui/components/custom/collections/collection-card";
import { GalleryGridContainer } from "@repo/ui/components/custom/gallery/gallery-grid";
import { MediaGalleryCardContent } from "@repo/ui/components/custom/gallery/media-gallery-card-content";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { cn } from "@repo/ui/lib/utils";
import { GalleryProvider } from "@repo/ui/providers/gallery.provider";
import { GripVertical, Pencil, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { type CSSProperties, useId } from "react";
import { hasVisibleMedia } from "@/lib/utils/visible-media";
import {
  isPrivateMedia,
  PrivateMediaMarker,
} from "@/modules/media/components/private-media-marker";

const DEFAULT_LAYOUT: PortfolioLayout = { name: "MASONRY", config: null };

/**
 * The board's width: full up to a cap, so wide screens don't blow every tile up. The editors'
 * empty state and loading placeholder use it too, so nothing jumps when the board appears.
 * Left-aligned, like the editor controls above it.
 */
export const MEDIA_ITEMS_BOARD_WIDTH_CLASS = "w-full max-w-[120rem]";

/** Media fit per layout, as the published grid (`gallery-layout.ts` in packages/ui). */
const MEDIA_CLASS: Record<PortfolioLayout["name"], string> = {
  MASONRY: "h-full w-full object-cover",
  UNIFORM: "max-h-full max-w-full h-auto w-auto object-contain",
  COLUMN_BASE: "h-full w-full object-cover",
};

export const boardItemId = (item: PortfolioItem) => `${item.item}-${item.id}`;

export function boardItemLabel(
  row: PortfolioItem,
  untitledLabel: string,
): string {
  switch (row.item) {
    case "media":
      return row.title || row.seo_filename || untitledLabel;
    case "collection":
      return row.title || untitledLabel;
  }
}

function showsTitles(layout: PortfolioLayout): boolean {
  return layout.name !== "MASONRY" && layout.config?.items?.show_title === true;
}

function isSingleColumn(layout: PortfolioLayout): boolean {
  if (layout.name !== "COLUMN_BASE") return false;
  const columns = layout.config?.layout?.columns ?? MIN_COLUMN_BASE_COLUMNS;
  return (
    Math.min(
      MAX_COLUMN_BASE_COLUMNS,
      Math.max(MIN_COLUMN_BASE_COLUMNS, columns),
    ) === 1
  );
}

/**
 * An editor's items (a portfolio's media and collections, or a collection's media), drawn in the
 * layout the published page uses with the published grid's own CSS (shapes, columns, titles), and
 * sorted by dragging each tile. In the portfolio editor, picking a layout or changing its options
 * redraws the board, so it is the preview too; a collection always draws its fixed layout. With
 * `onEdit`, each media tile also gets an edit button (collections don't), and a media still
 * processing shows a small spinner.
 */
export function MediaItemsBoard({
  items,
  layout = DEFAULT_LAYOUT,
  onReorder,
  onRemove,
  onEdit,
  editingLoadingId = null,
  pendingMediaIds,
  privateHint,
}: {
  items: PortfolioItem[];
  layout?: PortfolioLayout;
  onReorder: (items: PortfolioItem[]) => void;
  onRemove: (item: PortfolioItem) => void;
  /** Opens the media editor for a media tile. */
  onEdit?: (item: MediaPortfolioItem) => void;
  /** The media whose record is loading for the editor; every edit button waits on it. */
  editingLoadingId?: number | null;
  /** Media still processing (upload, save, AI metadata, cover change). */
  pendingMediaIds?: ReadonlySet<number>;
  /** What a private media's marker says about the published page, in the editor's words. */
  privateHint: string;
}) {
  const dndId = useId();
  const sensors = useSensors(
    // The whole tile drags: a mouse after a small move (so the remove button still clicks), a
    // finger after a short press (so a swipe over the board still scrolls the page).
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const ids = items.map(boardItemId);
  const tGallery = useTranslations("artists.gallery");
  // The shared gallery is English by default; its alt fallback is the only label the tiles use.
  const labels = {
    open: tGallery("open"),
    openAria: tGallery("openAria"),
    share: tGallery("share"),
    shared: tGallery("shared"),
    copied: tGallery("copied"),
    shareAria: tGallery("shareAria"),
    altFallback: tGallery("altFallback"),
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = ids.indexOf(String(active.id));
    const to = ids.indexOf(String(over.id));
    if (from === -1 || to === -1) return;
    onReorder(arrayMove(items, from, to));
  };

  return (
    // Only for the tiles' alt fallback; nothing opens a lightbox here.
    <GalleryProvider labels={labels}>
      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={ids} strategy={rectSortingStrategy}>
          <div className={MEDIA_ITEMS_BOARD_WIDTH_CLASS}>
            <GalleryGridContainer layout={layout}>
              {items.map((item, index) => (
                <SortableTile
                  key={boardItemId(item)}
                  item={item}
                  index={index}
                  layout={layout}
                  onRemove={() => onRemove(item)}
                  onEdit={
                    onEdit && item.item === "media"
                      ? () => onEdit(item)
                      : undefined
                  }
                  editingLoadingId={editingLoadingId}
                  isPending={
                    item.item === "media" && !!pendingMediaIds?.has(item.id)
                  }
                  privateHint={privateHint}
                />
              ))}
            </GalleryGridContainer>
          </div>
        </SortableContext>
      </DndContext>
    </GalleryProvider>
  );
}

function SortableTile({
  item,
  index,
  layout,
  onRemove,
  onEdit,
  editingLoadingId,
  isPending,
  privateHint,
}: {
  item: PortfolioItem;
  index: number;
  layout: PortfolioLayout;
  onRemove: () => void;
  onEdit?: () => void;
  editingLoadingId: number | null;
  isPending: boolean;
  privateHint: string;
}) {
  const t = useTranslations("atelier.itemsBoard");
  const tCommon = useTranslations("atelier.common");
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: boardItemId(item) });

  const label = boardItemLabel(item, t("untitled"));
  const title = showsTitles(layout) ? (item.title ?? "") : null;
  // Mouse and touch start a drag anywhere on the tile; the keyboard uses the grip button.
  const { onKeyDown, ...pointerListeners } = listeners ?? {};
  const isMedia = item.item === "media";
  // An attached collection with nothing visible has no cover: say so instead of a blank square.
  const isEmptyCollection =
    !isMedia && !hasVisibleMedia({ media: item.media ?? [] });
  // Collections are square tiles in every layout, as on the published page.
  const ratio = isMedia ? aspectRatioToCss(item.aspect_ratio) : "1 / 1";
  // Collections too (as a square): uncapped, a collection filled a single column's whole width.
  const singleColumn = isSingleColumn(layout);
  const isLoadingEditor = editingLoadingId === item.id && isMedia;
  const isEditBlocked = editingLoadingId !== null;
  // Listed and kept like any media, but the published page leaves it out: said on the tile.
  const privateMarker =
    isMedia && isPrivateMedia(item) ? (
      <PrivateMediaMarker
        label={t("privateLabel")}
        hint={privateHint}
        className={
          title !== null
            ? "ml-auto shrink-0 self-end pr-0 text-text-muted"
            : "absolute top-1.5 right-1.5 z-10 bg-bg/85 text-text-muted backdrop-blur-sm"
        }
      />
    ) : null;

  // Mirrors MediaGalleryCard: masonry and a single column size the tile from the media's ratio
  // (read by gallery-grid.css). The transform is always inline so the card's CSS hover lift and
  // its `transition: all` never fight the drag.
  const style = {
    ...(layout.name === "MASONRY" || singleColumn
      ? { "--media-ratio": ratio }
      : {}),
    ...(singleColumn && title === null ? { aspectRatio: ratio } : {}),
    // Translate only: scaling neighbours to the dragged tile's size squashes masonry tiles.
    transform: CSS.Translate.toString(transform) ?? "none",
    transition: transition ?? "none",
  } as CSSProperties;

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-single-column={singleColumn || undefined}
      data-show-title={title !== null || undefined}
      aria-busy={isPending || undefined}
      {...pointerListeners}
      className={cn(
        "media-gallery-card group relative block w-full cursor-grab select-none overflow-hidden [-webkit-touch-callout:none] [&_img]:pointer-events-none [&_video]:pointer-events-none active:cursor-grabbing motion-reduce:transition-none!",
        !isMedia && "p-0!",
        isDragging && "z-20 opacity-70 shadow-(--shadow-strong)",
      )}
    >
      {title !== null ? (
        // GalleryItemTitle's markup (the grid CSS styles it), plus an "Untitled" cue: the
        // published page leaves the caption blank, so the artist sees which pieces need a title.
        <span className="media-gallery-card__title flex w-full min-w-0 items-end text-sm leading-snug">
          <span
            className={cn(
              "line-clamp-2 min-w-0 text-left",
              // line-clamp hides overflow, which clipped the italic's slanted last letter: pr-1.
              title
                ? "font-medium text-text"
                : "pr-1 italic text-text-muted/70",
            )}
          >
            {title || t("untitled")}
          </span>
          {/* In the caption row when there is one, so it never covers the caption. */}
          {privateMarker}
        </span>
      ) : (
        privateMarker
      )}
      {isMedia ? (
        <MediaGalleryCardContent
          media={item}
          priority={false}
          mediaClassName={MEDIA_CLASS[layout.name]}
        />
      ) : isEmptyCollection ? (
        <div className="aspect-square w-full border-2 border-dashed border-border/60 bg-fg-2/5 flex flex-col items-center justify-center gap-2 p-4 text-center">
          <span className="line-clamp-2 text-sm font-medium text-text">
            {item.title || t("untitled")}
          </span>
          <span className="text-xs! text-text-muted">
            {tCommon("moduleCard.hiddenEmpty")}
          </span>
        </div>
      ) : (
        // The published page's collection tile (CollectionGalleryCard), so the board matches it.
        // pointer-events-none: the card's own link cursor and hover zoom read as clickable, but on the
        // board the tile only drags.
        <div className="pointer-events-none aspect-square w-full">
          <CollectionStackCard
            className="h-full w-full"
            collection={item}
            hideHoverTitle={title !== null}
            blockedLabel={tCommon("blocked")}
          />
        </div>
      )}

      {isPending ? (
        // Centred, so it never covers the caption or the bottom controls; it never blocks a drag.
        <span className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <span
            aria-hidden="true"
            className="flex size-7 items-center justify-center bg-bg/85 text-text backdrop-blur-sm"
          >
            <Spinner className="size-3.5" />
          </span>
          <span className="sr-only">{t("itemProcessing", { label })}</span>
        </span>
      ) : null}

      {/* The controls sit on the bottom corners, always over the media: a caption (on top) and a
          collection's "Blocked" badge (top-left) stay readable. The grip is the keyboard handle
          (Space to lift, arrows to move); with a pointer it is just a cue, the whole tile drags. */}
      <button
        type="button"
        ref={setActivatorNodeRef}
        aria-label={t("reorderItem", { label, position: index + 1 })}
        className="group/handle absolute bottom-0 left-0 z-10 flex size-11 cursor-grab items-end justify-start p-1.5 outline-none active:cursor-grabbing"
        {...attributes}
        onKeyDown={(event) => onKeyDown?.(event)}
      >
        {/* 44px target, small visible grip with the position. */}
        <span className="flex h-7 items-center gap-0.5 bg-bg/85 pl-1 pr-1.5 text-text backdrop-blur-sm group-focus-visible/handle:ring-2 group-focus-visible/handle:ring-text">
          <GripVertical aria-hidden="true" className="size-3.5" />
          <span className="text-[10px] font-medium tabular-nums">
            {index + 1}
          </span>
        </span>
      </button>

      {onEdit ? (
        <button
          type="button"
          aria-label={t("editItem", { label })}
          aria-busy={isLoadingEditor || undefined}
          // One record loads at a time: every edit button waits for it. aria-disabled rather
          // than disabled, so the focused button keeps focus for the drawer to return it to.
          aria-disabled={isEditBlocked || undefined}
          onClick={() => {
            if (!isEditBlocked) onEdit();
          }}
          // Pressing the button never lifts the tile.
          onMouseDown={(event) => event.stopPropagation()}
          onTouchStart={(event) => event.stopPropagation()}
          className="group/edit absolute bottom-0 right-11 z-10 flex size-11 cursor-pointer items-end justify-end p-1.5 outline-none aria-disabled:cursor-not-allowed"
        >
          <span className="flex size-7 items-center justify-center bg-bg/85 text-text-muted backdrop-blur-sm transition-colors hover:text-text group-focus-visible/edit:ring-2 group-focus-visible/edit:ring-text">
            {isLoadingEditor ? (
              <Spinner className="size-3.5" />
            ) : (
              <Pencil aria-hidden="true" className="size-3.5" />
            )}
          </span>
        </button>
      ) : null}

      <button
        type="button"
        aria-label={t("removeItem", { label })}
        onClick={onRemove}
        // Pressing the button never lifts the tile.
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        className="group/remove absolute bottom-0 right-0 z-10 flex size-11 cursor-pointer items-end justify-end p-1.5 outline-none"
      >
        <span className="flex size-7 items-center justify-center bg-bg/85 text-text-muted backdrop-blur-sm transition-colors hover:text-text group-focus-visible/remove:ring-2 group-focus-visible/remove:ring-text">
          <X aria-hidden="true" className="size-3.5" />
        </span>
      </button>
    </div>
  );
}
