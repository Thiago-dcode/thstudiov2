"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useState,
} from "react";
import {
  type MediaEditor,
  type UseMediaEditorOptions,
  useMediaEditor,
} from "./use-media-editor";

type EditMediaState = MediaEditor & {
  isDrawerOpen: boolean;
  setDrawerOpen: (open: boolean) => void;
};

const EditMediaContext = createContext<EditMediaState | null>(null);

type EditMediaProviderProps = Omit<UseMediaEditorOptions, "closeDrawer"> & {
  /** Controlled open state (e.g. a page that opens the editor itself); omit to let it own it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
};

/**
 * One media's editor: its saved state, the draft in the media provider, the save / AI / cover /
 * delete flows and the drawer's open state. Everything inside reads it with `useEditMedia` (the
 * library card's tile, `EditMediaDrawer`). Key it by media id when the media can change, so a
 * draft view, a tab or a pending cover never leaks into the next one.
 */
export function EditMediaProvider({
  open,
  onOpenChange,
  children,
  ...options
}: EditMediaProviderProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isDrawerOpen = open ?? uncontrolledOpen;

  const setDrawerOpen = useCallback(
    (next: boolean) => {
      if (open === undefined) setUncontrolledOpen(next);
      onOpenChange?.(next);
    },
    [open, onOpenChange],
  );

  const editor = useMediaEditor({
    ...options,
    closeDrawer: () => setDrawerOpen(false),
  });

  return (
    <EditMediaContext.Provider
      value={{ ...editor, isDrawerOpen, setDrawerOpen }}
    >
      {children}
    </EditMediaContext.Provider>
  );
}

export function useEditMedia(): EditMediaState {
  const state = useContext(EditMediaContext);
  if (!state) {
    throw new Error("useEditMedia must be used inside EditMediaProvider");
  }
  return state;
}
