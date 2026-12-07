"use client";

import type { Media } from "@repo/common-lib/types/media";
import { useEffect, useRef } from "react";
import { useMedia } from "@/modules/media/providers/media.provider";

/**
 * A save or AI run landed in the media provider (from the board's editor, the library, or a
 * drawer since closed): show it on the board and in the cached record. Its own component, so the
 * upload list's frequent changes (progress ticks) re-render only this, never the editor's
 * context. Each landed record is applied once, so a later render never re-applies an older one
 * over a newer cover change; whatever had already landed when this mounted is skipped.
 */
export function BoardMediaLandingSync({
  onLanded,
  updateMediaRecord,
}: {
  onLanded: (media: Media) => void;
  updateMediaRecord: (media: Media) => void;
}) {
  const { mediaUploads } = useMedia();
  const appliedLandingsRef = useRef<WeakSet<Media> | null>(null);
  useEffect(() => {
    const seeding = appliedLandingsRef.current === null;
    const applied = appliedLandingsRef.current ?? new WeakSet<Media>();
    appliedLandingsRef.current = applied;
    for (const upload of mediaUploads) {
      const landed = upload.data;
      if (!landed || upload.deleted || applied.has(landed)) continue;
      applied.add(landed);
      if (seeding) continue;
      onLanded(landed);
      // The notification carries no categories: a save that changed them brings its own, as in
      // the editor.
      const categories = upload.input.categories;
      updateMediaRecord(categories ? { ...landed, categories } : landed);
    }
  }, [mediaUploads, onLanded, updateMediaRecord]);
  return null;
}
