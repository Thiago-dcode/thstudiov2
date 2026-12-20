import { useMemo } from "react";

/** The saved entity an editor is working on, as the list cards need to name and open it. */
export type EditorEntry = { id: number; slug: string; title: string };

/** What opening another entry would interrupt: a running save, or an unsaved draft. */
export type SwitchBlocker = EditorEntry & { kind: "saving" | "unsaved" };

/**
 * What opening the entry `itemId` would interrupt, or `null`. A save in flight wins over an
 * unsaved draft; the entry that is itself saving or being edited never blocks itself.
 */
export function getSwitchBlocker({
  itemId,
  updating,
  draft,
}: {
  itemId: number;
  updating: EditorEntry | null;
  draft: EditorEntry | null;
}): SwitchBlocker | null {
  if (updating && updating.id !== itemId) {
    return { kind: "saving", ...updating };
  }
  if (draft && draft.id !== itemId) {
    return { kind: "unsaved", ...draft };
  }
  return null;
}

/**
 * How one list card relates to the editor: is its save running, does it hold the unsaved draft,
 * and what would opening it interrupt. Nothing visual; the card decides how to show it.
 */
export function useCardEditingState({
  itemId,
  current,
  hasFormChanged,
  updating,
}: {
  itemId: number;
  /** The saved entity open in the editor, if any (none while creating). */
  current?: EditorEntry;
  hasFormChanged: boolean;
  /** The entity whose update is in flight (`null` when idle or creating). */
  updating: EditorEntry | null;
}) {
  const currentId = current?.id;
  const currentSlug = current?.slug;
  const currentTitle = current?.title;
  // The title is the saved one, so the warning names what the author sees on the list.
  const draft = useMemo<EditorEntry | null>(
    () =>
      !updating &&
      currentId !== undefined &&
      currentSlug !== undefined &&
      currentTitle !== undefined &&
      hasFormChanged
        ? { id: currentId, slug: currentSlug, title: currentTitle }
        : null,
    [updating, currentId, currentSlug, currentTitle, hasFormChanged],
  );

  return {
    isUpdating: updating?.id === itemId,
    isEditing: draft?.id === itemId,
    draft,
    blocker: getSwitchBlocker({ itemId, updating, draft }),
  };
}
