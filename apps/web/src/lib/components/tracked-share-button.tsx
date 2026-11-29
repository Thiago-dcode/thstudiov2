"use client";

import {
  ShareButton,
  type ShareButtonProps,
} from "@repo/ui/components/custom/share-button";
import type { ShareMethod } from "@/lib/analytics/events";
import { trackEvent } from "@/lib/analytics/track";
import { useSession } from "@/lib/providers/session.provider";

/** The signed-in viewer owns these pages: their share is distribution, a visitor's is `share`. */
export const useIsArtistOwner = (username: string) => {
  const { session } = useSession();
  return session?.username?.toLowerCase() === username.toLowerCase();
};

/**
 * The artist-page Share button. A server parent renders it with plain props: the analytics
 * callback lives here, so `ShareButton` (packages/ui) stays free of app logic.
 */
export const TrackedShareButton = ({
  username,
  ...props
}: Omit<ShareButtonProps, "onShared"> & { username: string }) => {
  const isOwner = useIsArtistOwner(username);
  const onShared = (method: ShareMethod) => {
    if (isOwner) {
      trackEvent("portfolio_link_copied", {
        surface: "artist_page",
        method,
        content_type: "profile",
      });
    } else {
      trackEvent("share", { method, content_type: "profile" });
    }
  };
  return <ShareButton {...props} onShared={onShared} />;
};
