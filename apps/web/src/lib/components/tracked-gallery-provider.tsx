"use client";

import { GalleryProvider } from "@repo/ui/providers/gallery.provider";
import type { ComponentProps } from "react";
import type { ShareMethod } from "@/lib/analytics/events";
import { trackEvent } from "@/lib/analytics/track";
import { useIsArtistOwner } from "./tracked-share-button";

/**
 * `GalleryProvider` for an artist's public portfolio and collection pages, reporting media link
 * copies and shares (`portfolio_link_copied` for the owner, `share` for visitors). Server pages
 * render it with plain props only.
 */
export const TrackedGalleryProvider = ({
  username,
  ...props
}: Omit<ComponentProps<typeof GalleryProvider>, "onShared"> & {
  username: string;
}) => {
  const isOwner = useIsArtistOwner(username);
  const onShared = (method: ShareMethod) => {
    if (isOwner) {
      trackEvent("portfolio_link_copied", {
        surface: "gallery",
        method,
        content_type: "media",
      });
    } else {
      trackEvent("share", { method, content_type: "media" });
    }
  };
  return <GalleryProvider {...props} onShared={onShared} />;
};
