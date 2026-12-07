"use client";

import type { Media } from "@repo/common-lib/types/media";
import { useCallback, useMemo, useRef, useState } from "react";
import { getAllUserMediaAction } from "@/modules/media/server-actions/get-all-user-media.action";

/**
 * How long a cached record is trusted. Below the API's signed-URL lifetime (1h,
 * `STORAGE_SIGNED_URL_EXPIRATION`), so a video never opens on an expired `url`/`video_preview`.
 */
const MEDIA_RECORD_TTL_MS = 45 * 60 * 1000;

/** `busy`: another load is running, nothing was asked. `failed`: the read errored or found nothing. */
export type MediaRecordLoad =
  | { status: "loaded"; media: Media }
  | { status: "busy" }
  | { status: "failed" };

export type MediaRecordCache = {
  /**
   * The full record for `id`: from memory when it was loaded (or refreshed) recently, otherwise
   * read once from the owner's media list. One load at a time.
   */
  load: (id: number) => Promise<MediaRecordLoad>;
  /** Merges a newer copy into an entry that is already cached; never adds one. */
  update: (media: Media) => void;
  evict: (id: number) => void;
  /** The media being read right now, so its trigger can show progress. */
  loadingId: number | null;
};

type CachedRecord = { media: Media; storedAt: number };

/**
 * Full media records loaded on demand (on a click, never on mount) and kept for as long as the
 * calling component lives, so reopening the same media costs no request.
 */
export function useMediaRecordCache(userId: number): MediaRecordCache {
  const records = useRef(new Map<number, CachedRecord>());
  // The ref guards against overlapping loads; the state is what the UI renders.
  const loadingRef = useRef<number | null>(null);
  const [loadingId, setLoadingId] = useState<number | null>(null);

  const load = useCallback(
    async (id: number): Promise<MediaRecordLoad> => {
      const cached = records.current.get(id);
      if (cached && Date.now() - cached.storedAt < MEDIA_RECORD_TTL_MS) {
        return { status: "loaded", media: cached.media };
      }
      if (loadingRef.current !== null) return { status: "busy" };

      loadingRef.current = id;
      setLoadingId(id);
      try {
        const result = await getAllUserMediaAction(userId, { ids: [id] });
        const record = result.data?.[0];
        if (!record || record.id !== id) {
          records.current.delete(id);
          return { status: "failed" };
        }
        records.current.set(id, { media: record, storedAt: Date.now() });
        return { status: "loaded", media: record };
      } catch {
        return { status: "failed" };
      } finally {
        loadingRef.current = null;
        setLoadingId(null);
      }
    },
    [userId],
  );

  // A landed record comes freshly signed, so it restarts the entry's clock.
  const update = useCallback((media: Media) => {
    const cached = records.current.get(media.id);
    if (cached) {
      records.current.set(media.id, {
        media: { ...cached.media, ...media },
        storedAt: Date.now(),
      });
    }
  }, []);

  const evict = useCallback((id: number) => {
    records.current.delete(id);
  }, []);

  return useMemo(
    () => ({ load, update, evict, loadingId }),
    [load, update, evict, loadingId],
  );
}
