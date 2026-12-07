"use client";

import type { PortfolioLayout } from "@repo/common-lib/types/layout";
import type { Media } from "@repo/common-lib/types/media";
import type {
  MediaPortfolioItem,
  PortfolioItem,
} from "@repo/common-lib/types/portfolio";
import { MediaHelper } from "@repo/common-lib/utils/media";
import { toast } from "@repo/ui/sonner";
import { useTranslations } from "next-intl";
import { useCallback, useMemo, useRef, useState } from "react";
import { MediaItemsBoard } from "@/modules/media/components/items-board/media-items-board";
import { EditMediaProvider } from "@/modules/media/components/media-editor/edit-media.provider";
import { EditMediaDrawer } from "@/modules/media/components/media-editor/edit-media-drawer";
import type { BoardMediaEditing } from "@/modules/media/hooks/use-board-media-editing";
import { useMedia } from "@/modules/media/providers/media.provider";

function sameIds(a: ReadonlySet<number>, b: ReadonlySet<number>): boolean {
  if (a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/**
 * The media items board with its media editor: the pencil loads the record (once, then from the
 * editor's cache) and opens the shared drawer, and a media still processing shows its spinner.
 * The editing state comes from the editor's provider (`useBoardMediaEditing`), so it outlives
 * this board; deleting from the drawer hands the media to `onMediaDeleted`, which takes it off
 * the draft and says so.
 */
export function EditableMediaItemsBoard({
  items,
  layout,
  onReorder,
  onRemove,
  editing,
  username,
  privateHint,
  onMediaDeleted,
}: {
  items: PortfolioItem[];
  layout?: PortfolioLayout;
  onReorder: (items: PortfolioItem[]) => void;
  onRemove: (item: PortfolioItem) => void;
  editing: BoardMediaEditing;
  username: string;
  privateHint: string;
  onMediaDeleted: (media: Media) => void;
}) {
  const t = useTranslations("atelier.itemsBoard");
  const { mediaUploads } = useMedia();
  const { mediaRecords, pendingCovers, trackCoverChange } = editing;
  // Kept after the drawer closes, so its close animation still has content; cleared on delete.
  const [editingMedia, setEditingMedia] = useState<Media | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);

  // The same signals the editor reads for its own busy state (the provider's entry, or the landed
  // row's status), so a media never opened here still shows that it is processing. The previous
  // set is kept while its ids are the same, so upload progress ticks don't re-render every tile.
  const pendingMediaIdsRef = useRef<ReadonlySet<number>>(new Set());
  const pendingMediaIds = useMemo(() => {
    const ids = new Set<number>();
    for (const upload of mediaUploads) {
      const id = upload.data?.id ?? upload.id;
      if (id === undefined) continue;
      if (upload.pending || MediaHelper.isLoading(upload.data)) ids.add(id);
    }
    for (const id of pendingCovers.keys()) ids.add(id);
    const previous = pendingMediaIdsRef.current;
    return sameIds(previous, ids) ? previous : ids;
  }, [mediaUploads, pendingCovers]);
  pendingMediaIdsRef.current = pendingMediaIds;

  // Landed saves, AI runs and cover changes reach the board and this cache through the editor's
  // provider, whether or not the drawer is still open on that media.
  const { load: loadMediaRecord, evict } = mediaRecords;

  const handleEdit = useCallback(
    async (item: MediaPortfolioItem) => {
      const result = await loadMediaRecord(item.id);
      // Another media is still loading: this click is ignored, not a failure.
      if (result.status === "busy") return;
      if (result.status === "failed") {
        toast.error(t("editLoadFailed"));
        return;
      }
      setEditingMedia(result.media);
      setIsEditorOpen(true);
    },
    [loadMediaRecord, t],
  );

  const handleMediaDeleted = useCallback(
    (media: Media) => {
      evict(media.id);
      onMediaDeleted(media);
      setEditingMedia(null);
    },
    [evict, onMediaDeleted],
  );

  return (
    <>
      <MediaItemsBoard
        items={items}
        layout={layout}
        onReorder={onReorder}
        onRemove={onRemove}
        onEdit={handleEdit}
        editingLoadingId={mediaRecords.loadingId}
        pendingMediaIds={pendingMediaIds}
        privateHint={privateHint}
      />

      {editingMedia ? (
        // Keyed by media, so a draft view, a tab or a pending cover never leaks into the next
        // one. The cover change is tracked by the editor's provider (tile spinner, toast), so it
        // outlives the drawer.
        <EditMediaProvider
          key={editingMedia.id}
          media={editingMedia}
          username={username}
          open={isEditorOpen}
          onOpenChange={setIsEditorOpen}
          onDeleted={handleMediaDeleted}
          coverTracking={{
            pendingCover: pendingCovers.get(editingMedia.id) ?? null,
            onQueued: (cover) => trackCoverChange(editingMedia.id, cover),
          }}
        >
          <EditMediaDrawer />
        </EditMediaProvider>
      ) : null}
    </>
  );
}
