"use client";

import type { Media } from "@repo/common-lib/types/media";
import { MediaHelper } from "@repo/common-lib/utils/media";
import { toast } from "@repo/ui/sonner";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  COVER_PENDING_TIMEOUT_MS,
  coverMoved,
  type PendingCover,
} from "@/modules/media/components/media-editor/use-media-editor";
import {
  type MediaRecordCache,
  useMediaRecordCache,
} from "@/modules/media/hooks/use-media-record-cache";
import { useSubscribeToUserNotification } from "@/modules/user-notifications/hooks/useSubscribeToUserNotification";

export type BoardMediaEditing = {
  /**
   * Full media records the board's editor loaded, kept for as long as the calling editor's draft:
   * the editor's pages and steps mount and unmount, its provider doesn't.
   */
  mediaRecords: MediaRecordCache;
  /** Cover changes queued from the board's editor and not landed yet, by media id. */
  pendingCovers: ReadonlyMap<number, PendingCover>;
  trackCoverChange: (mediaId: number, cover: PendingCover) => void;
};

/**
 * The editing state behind a media items board (the portfolio's and the collection's): the
 * loaded-record cache, the cover changes queued from its drawer, and the worker's notifications
 * that land on the board. Called once by each editor's provider, so it lives exactly as long as
 * the draft it keeps in sync. `onLanded` shows a landed media on the draft; keep it stable.
 */
export function useBoardMediaEditing({
  userId,
  callbackId,
  onLanded,
  onDeleted,
}: {
  userId: number;
  /** The notification subscription's id, one per editor. */
  callbackId: string;
  onLanded: (media: Media) => void;
  /**
   * A media of the draft was deleted (here, in the library, in another tab). Take it off the
   * draft: the API refuses to save a media pending deletion ("Media not found"). Keep it stable.
   */
  onDeleted: (mediaId: number) => void;
}): BoardMediaEditing {
  const t = useTranslations("atelier.media.card");
  const mediaRecords = useMediaRecordCache(userId);
  const { update: updateMediaRecord, evict: evictMediaRecord } = mediaRecords;

  // Cover changes queued from the board's editor, by media id. Kept here, not in the drawer, so
  // the tile spinner and the updated / refused toast survive closing it or opening another media.
  // The ref is the source of truth (a second notification must not toast again before a render);
  // the state mirrors it for rendering.
  const pendingCoversRef = useRef<Map<number, PendingCover>>(new Map());
  const [pendingCovers, setPendingCovers] = useState<
    ReadonlyMap<number, PendingCover>
  >(pendingCoversRef.current);
  const coverTimersRef = useRef(new Map<number, number>());

  const settleCover = useCallback(
    (mediaId: number, landed: Media | null) => {
      const pending = pendingCoversRef.current.get(mediaId);
      if (!pending) return;
      window.clearTimeout(coverTimersRef.current.get(mediaId));
      coverTimersRef.current.delete(mediaId);
      const next = new Map(pendingCoversRef.current);
      next.delete(mediaId);
      pendingCoversRef.current = next;
      setPendingCovers(next);
      if (!landed) return;
      if (coverMoved(pending, landed)) {
        toast.success(t("coverUpdated"));
      } else {
        toast.error(t("coverRejected"));
      }
    },
    [t],
  );

  const trackCoverChange = useCallback(
    (mediaId: number, cover: PendingCover) => {
      const next = new Map(pendingCoversRef.current);
      next.set(mediaId, cover);
      pendingCoversRef.current = next;
      setPendingCovers(next);
      window.clearTimeout(coverTimersRef.current.get(mediaId));
      // Gives up silently, as the library does: the tile then shows what it has.
      coverTimersRef.current.set(
        mediaId,
        window.setTimeout(
          () => settleCover(mediaId, null),
          COVER_PENDING_TIMEOUT_MS,
        ),
      );
    },
    [settleCover],
  );

  useEffect(() => {
    const timers = coverTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
    };
  }, []);

  // The worker's notifications reach the board and the cache whether or not a drawer is open. A
  // cover change has no upload entry, so this is its only news; a delete anywhere (the drawer,
  // the library, another tab) takes the media off the draft and drops its cached record.
  useSubscribeToUserNotification({
    callbackId,
    createUpdateMediaCallback: (payload) => {
      // A busy row is a job still running; its finished state follows.
      if (MediaHelper.isLoading(payload)) return;
      onLanded(payload);
      updateMediaRecord(payload);
      settleCover(payload.id, payload);
    },
    onDeleteMediaCallback: ({ id }) => {
      onDeleted(id);
      evictMediaRecord(id);
      settleCover(id, null);
    },
  });

  return useMemo(
    () => ({ mediaRecords, pendingCovers, trackCoverChange }),
    [mediaRecords, pendingCovers, trackCoverChange],
  );
}
