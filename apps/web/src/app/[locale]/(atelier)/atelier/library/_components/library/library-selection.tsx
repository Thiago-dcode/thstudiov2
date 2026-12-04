"use client";

import { type ReactNode, useMemo } from "react";
import { useMedia } from "@/modules/media/providers/media.provider";
import SelectMediaProvider from "@/modules/media/providers/select-media.provider";
import { useLibrary } from "./library";
import { isProcessingUpload } from "./library-media-actions";

/** Selection over the grid's media that can be acted on: finished, and not busy being saved. */
export function LibrarySelection({ children }: { children: ReactNode }) {
  const { liveMedia } = useLibrary();
  const { isMediaLoading } = useMedia();
  const selectable = useMemo(
    () =>
      liveMedia.filter(
        (item) =>
          !isProcessingUpload(item) &&
          item.status === "COMPLETED" &&
          !isMediaLoading(item),
      ),
    [liveMedia, isMediaLoading],
  );

  return (
    <SelectMediaProvider media={selectable}>{children}</SelectMediaProvider>
  );
}
