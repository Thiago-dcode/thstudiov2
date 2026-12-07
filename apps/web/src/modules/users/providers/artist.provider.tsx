"use client";

import type {
  ArtistPublicSections,
  PublicCompactUser,
  UserProfile,
} from "@repo/common-lib/types/user";
import { createContext, type ReactNode, useContext, useMemo } from "react";

/** Compact public fields plus the avatar the header shows beside the username. */
export type ArtistContextArtist = PublicCompactUser &
  Pick<UserProfile, "avatar">;

type ArtistContextType = {
  artist: ArtistContextArtist | null;
  /** What the artist's section pages list; `null` when the profile didn't load. */
  sections: ArtistPublicSections | null;
};

const ArtistContext = createContext<ArtistContextType | null>(null);

export const useArtist = () => {
  const context = useContext(ArtistContext);
  if (!context) {
    throw new Error("useArtist must be used within an ArtistProvider");
  }
  return context;
};

/**
 * The artist whose pages are being viewed, for client components such as the header and the
 * contact dialog. The data comes from the server (the artist layout) on purpose: it used to be
 * read through a server action on mount, and that action's response was a revalidated full RSC
 * re-render of the page, which inserted the whole head metadata block a second time.
 */
export const ArtistProvider = ({
  artist,
  sections,
  children,
}: {
  artist: ArtistContextArtist | null;
  sections: ArtistPublicSections | null;
  children: ReactNode;
}) => {
  const value = useMemo(() => ({ artist, sections }), [artist, sections]);
  return (
    <ArtistContext.Provider value={value}>{children}</ArtistContext.Provider>
  );
};
