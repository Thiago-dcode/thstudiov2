"use client";

import type { Media } from "@repo/common-lib/types/media";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";

type SelectMediaContextType = {
  /** The selected media, in the order of the provider's `media`, as they are now. */
  selectedMedia: Media[];
  selectionCount: number;
  /** Every selectable media is selected (false when there is none). */
  allSelected: boolean;
  isSelectable: (id: number) => boolean;
  isSelected: (id: number) => boolean;
  /** Flips one media. With `range` (Shift) it selects everything since the last one flipped. */
  toggleOne: (id: number, options?: { range?: boolean }) => void;
  selectAll: () => void;
  unSelectMany: (ids: number[]) => void;
  unSelectAll: () => void;
};

const SelectMediaContext = createContext<SelectMediaContextType | null>(null);

export const useSelectMedia = () => {
  const context = useContext(SelectMediaContext);
  if (!context) {
    throw new Error("useSelectMedia must be used within a SelectMediaProvider");
  }
  return context;
};

/**
 * Selection over `media`: everything that can be selected right now, in display order. Only ids are
 * kept, so the selected rows are never stale, and a media that leaves the list (deleted, moved away,
 * busy being saved) is no longer counted; a busy one counts again once it is back.
 */
export const SelectMediaProvider = ({
  media,
  children,
}: {
  media: Media[];
  children: ReactNode;
}) => {
  const [ids, setIds] = useState<ReadonlySet<number>>(() => new Set());
  const lastToggledId = useRef<number | null>(null);

  const selectableIds = useMemo(
    () => new Set(media.map((item) => item.id)),
    [media],
  );
  const selectedMedia = useMemo(
    () => media.filter((item) => ids.has(item.id)),
    [media, ids],
  );

  const setMany = useCallback((targets: number[], selected: boolean) => {
    setIds((prev) => {
      const next = new Set(prev);
      for (const id of targets) {
        if (selected) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const isSelectable = useCallback(
    (id: number) => selectableIds.has(id),
    [selectableIds],
  );
  const isSelected = useCallback(
    (id: number) => ids.has(id) && selectableIds.has(id),
    [ids, selectableIds],
  );

  const unSelectMany = useCallback(
    (targets: number[]) => setMany(targets, false),
    [setMany],
  );

  const toggleOne = useCallback(
    (id: number, { range = false }: { range?: boolean } = {}) => {
      const index = media.findIndex((item) => item.id === id);
      if (index === -1) return;
      const anchor = media.findIndex(
        (item) => item.id === lastToggledId.current,
      );
      lastToggledId.current = id;
      if (range && anchor !== -1) {
        const [from, to] = anchor < index ? [anchor, index] : [index, anchor];
        setMany(
          media.slice(from, to + 1).map((item) => item.id),
          true,
        );
        return;
      }
      setMany([id], !ids.has(id));
    },
    [media, ids, setMany],
  );

  const selectAll = useCallback(
    () =>
      setMany(
        media.map((item) => item.id),
        true,
      ),
    [media, setMany],
  );
  const unSelectAll = useCallback(() => {
    lastToggledId.current = null;
    setIds(new Set());
  }, []);

  const value = useMemo<SelectMediaContextType>(
    () => ({
      selectedMedia,
      selectionCount: selectedMedia.length,
      allSelected: media.length > 0 && selectedMedia.length === media.length,
      isSelectable,
      isSelected,
      toggleOne,
      selectAll,
      unSelectMany,
      unSelectAll,
    }),
    [
      media,
      selectedMedia,
      isSelectable,
      isSelected,
      toggleOne,
      selectAll,
      unSelectMany,
      unSelectAll,
    ],
  );

  return (
    <SelectMediaContext.Provider value={value}>
      {children}
    </SelectMediaContext.Provider>
  );
};

export default SelectMediaProvider;
