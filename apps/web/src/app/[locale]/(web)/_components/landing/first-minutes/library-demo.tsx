"use client";

import { cn } from "@repo/ui/lib/utils";
import { Check, Folder, FolderOpen, X } from "lucide-react";
import NextImage from "next/image";
import { useTranslations } from "next-intl";
import {
  type FocusEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { buildMediaItem } from "../hero/random-grid";

type FolderId = "library" | "lanzarote" | "portraits";

const FOLDERS: FolderId[] = ["library", "lanzarote", "portraits"];

type LibraryDemoPhoto = { id: string; url: string; name: string };

/**
 * The batch step 1 "uploaded": the same hero CDN photos and camera-style names, fixed (not
 * shuffled) so the server HTML and the hydrated client always match.
 */
const PHOTOS: LibraryDemoPhoto[] = (
  [
    ["PORTRAIT", 3, "DSC_0412.jpg"],
    ["LANDSCAPE", 2, "DSC_0418.jpg"],
    ["PORTRAIT", 7, "DSC_0431.jpg"],
    ["LANDSCAPE", 5, "DSC_0437.jpg"],
    ["PORTRAIT", 11, "DSC_0450.jpg"],
    ["LANDSCAPE", 9, "DSC_0466.jpg"],
    ["PORTRAIT", 14, "DSC_0472.jpg"],
    ["LANDSCAPE", 12, "DSC_0489.jpg"],
  ] as const
).map(([shape, index, name]) => ({
  id: name,
  url: buildMediaItem(shape, index).url,
  name,
}));

/** Everything starts unsorted, in the library itself. */
const initialPlacement = (): Record<string, FolderId> =>
  Object.fromEntries(PHOTOS.map((photo) => [photo.id, "library"]));

/** The selection bar's actions, in the real bar's order. Only Move works in the demo. */
type Menu = "edit" | "move" | "delete";
const MENUS: Menu[] = ["edit", "move", "delete"];
const MENU_LABEL = {
  edit: "editCount",
  move: "moveCount",
  delete: "deleteCount",
} as const;

/** An action's popover: above the bar, right-aligned with the actions. */
const POPOVER_CLASS =
  "absolute bottom-full right-0 z-20 mb-2 flex w-48 flex-col border border-border-em bg-bg p-1 text-left shadow-(--shadow-strong) motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300";

/** The mock's small UI text: it stands in for the app, so it stays well below body size. */
const UI_TEXT = "text-[0.6875rem]! leading-snug";
const UI_MUTED = `${UI_TEXT} text-text-muted`;
const FOCUS_RING =
  "outline-none focus-visible:ring-2 focus-visible:ring-text focus-visible:ring-offset-1 focus-visible:ring-offset-bg";

/**
 * Step 2's interactive stand-in for a screenshot: the core of the atelier library. Tap photos to
 * select them, then move them all into a folder at once; the folders above show where everything
 * went. Edit and Delete open a popover that explains what they would do (nothing is edited or
 * deleted). Drawn with the real library's own strings. Nothing is saved: "start over"
 * puts every photo back.
 */
export function LibraryDemo({ label }: { label: string }) {
  const t = useTranslations("landing.firstMinutes");
  const tLibrary = useTranslations("atelier.library");
  const tGrid = useTranslations("atelier.media.grid");

  const [placement, setPlacement] = useState(initialPlacement);
  const [folder, setFolder] = useState<FolderId>("library");
  const [selected, setSelected] = useState<string[]>([]);
  /** The open popover of the selection bar's actions, if any. */
  const [menu, setMenu] = useState<Menu | null>(null);
  /** The last action's outcome, announced to screen readers and shown in the bar. */
  const [status, setStatus] = useState("");
  const actionsRef = useRef<HTMLDivElement>(null);
  const menuButtonRefs = useRef<Partial<Record<Menu, HTMLButtonElement>>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const photosRef = useRef<HTMLUListElement>(null);
  const photosContain = (node: Node) =>
    photosRef.current?.contains(node) ?? false;
  const menuId = useId();

  /**
   * Where focus goes when the control that had it disappears (the whole selection bar after a
   * move or a clear, "start over" once everything is back): the demo itself, so keyboard users
   * stay in place instead of falling back to the top of the page.
   */
  const focusDemo = () => rootRef.current?.focus({ preventScroll: true });

  const folderName = (id: FolderId) =>
    id === "library"
      ? tLibrary("backToLibrary")
      : t(
          id === "lanzarote"
            ? "libraryDemo.folders.lanzarote"
            : "libraryDemo.folders.portraits",
        );
  const countIn = (id: FolderId) =>
    PHOTOS.filter((photo) => placement[photo.id] === id).length;
  const visible = PHOTOS.filter((photo) => placement[photo.id] === folder);
  const allSelected =
    visible.length > 0 && visible.every((photo) => selected.includes(photo.id));
  const changed = PHOTOS.some((photo) => placement[photo.id] !== "library");

  // A tap outside the actions closes their popover.
  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!actionsRef.current?.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [menu]);

  const openFolder = (id: FolderId) => {
    setFolder(id);
    setSelected([]);
    setMenu(null);
  };

  const toggle = (id: string) => {
    setStatus("");
    setSelected((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  };

  const moveTo = (target: FolderId) => {
    const count = selected.length;
    setPlacement((current) => ({
      ...current,
      ...Object.fromEntries(selected.map((id) => [id, target])),
    }));
    setSelected([]);
    setMenu(null);
    setStatus(tLibrary("move.moved", { count, folder: folderName(target) }));
    focusDemo();
  };

  const clearSelection = () => {
    setSelected([]);
    focusDemo();
  };

  const startOver = () => {
    setPlacement(initialPlacement());
    setFolder("library");
    setSelected([]);
    setMenu(null);
    setStatus("");
    focusDemo();
  };

  // Tabbing out of the actions closes their popover, as a tap outside does.
  const onActionsBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!actionsRef.current?.contains(event.relatedTarget as Node | null)) {
      setMenu(null);
    }
  };

  // Escape closes an open popover first, then clears the selection (as in the real library).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape") return;
    if (menu) {
      menuButtonRefs.current[menu]?.focus();
      setMenu(null);
    } else if (selected.length) {
      // Focus stays on a photo if it was on one; from the bar it would be lost with the bar.
      if (event.target instanceof Node && photosContain(event.target)) {
        setSelected([]);
      } else clearSelection();
    } else return;
    event.stopPropagation();
  };

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="relative select-none border border-border bg-fg text-text outline-none"
    >
      <div className="flex items-center justify-between gap-4 border-b border-border px-4 py-3">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="truncate text-sm! font-medium">
            {folderName(folder)}
          </span>
          <span className={`${UI_MUTED} shrink-0 tabular-nums`}>
            {tLibrary("mediaCount", { count: visible.length })}
          </span>
        </span>
        <span className="-my-2 flex shrink-0 items-center gap-1">
          {changed && (
            <button
              type="button"
              onClick={startOver}
              className={cn(
                UI_TEXT,
                FOCUS_RING,
                "min-h-11 cursor-pointer px-1 text-text-muted underline underline-offset-4 hover:text-text",
              )}
            >
              {t("libraryDemo.startOver")}
            </button>
          )}
        </span>
      </div>

      <div className="flex flex-col gap-3 p-3">
        <nav aria-label={tLibrary("folders")}>
          <p className={`${UI_MUTED} px-1.5 pb-1.5 uppercase tracking-wider`}>
            {tLibrary("folders")}
          </p>
          <ul className="flex flex-wrap gap-1">
            {FOLDERS.map((id) => {
              const active = id === folder;
              const Icon = active ? FolderOpen : Folder;
              return (
                <li key={id}>
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => openFolder(id)}
                    className={cn(
                      UI_TEXT,
                      FOCUS_RING,
                      "flex min-h-11 cursor-pointer items-center gap-1.5 border px-2 text-left transition-colors duration-300",
                      active
                        ? "border-text text-text"
                        : "border-transparent text-text-muted hover:text-text",
                    )}
                  >
                    <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="truncate">{folderName(id)}</span>
                    <span className="tabular-nums text-text-muted">
                      {countIn(id)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="flex min-w-0 flex-col gap-2">
          {visible.length ? (
            <ul ref={photosRef} className="grid grid-cols-4 gap-1.5">
              {visible.map((photo) => {
                const isSelected = selected.includes(photo.id);
                return (
                  <li key={photo.id} className="min-w-0">
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      aria-label={photo.name}
                      onClick={() => toggle(photo.id)}
                      className={cn(
                        FOCUS_RING,
                        "group relative block aspect-3/4 w-full cursor-pointer overflow-hidden bg-bg",
                      )}
                    >
                      <NextImage
                        src={photo.url}
                        alt=""
                        fill
                        sizes="(min-width: 1280px) 8vw, (min-width: 768px) 13vw, 22vw"
                        className={cn(
                          "object-cover transition-transform duration-300 motion-reduce:transition-none",
                          isSelected && "scale-90",
                        )}
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "absolute left-1 top-1 flex size-4 items-center justify-center rounded-full border transition-colors duration-300",
                          isSelected
                            ? "border-text bg-text text-bg"
                            : "border-bg/80 bg-bg/40 opacity-0 group-hover:opacity-100 max-tablet:opacity-100",
                        )}
                      >
                        {isSelected && <Check className="size-3" />}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={`${UI_MUTED} py-10 text-center italic`}>
              {tLibrary("emptyFolder")}
            </p>
          )}
        </div>
      </div>

      {/* The selection bar: the real one floats at the bottom of the screen; here it closes the
          mock. With nothing selected it holds the hint, or the last move's outcome. */}
      <div className="flex min-h-14 flex-wrap items-center gap-1 border-t border-border px-3 py-2">
        {selected.length ? (
          <>
            <button
              type="button"
              onClick={clearSelection}
              aria-label={tLibrary("selection.clear")}
              title={tLibrary("selection.clear")}
              className={cn(
                FOCUS_RING,
                "flex size-11 shrink-0 cursor-pointer items-center justify-center text-text-muted hover:text-text",
              )}
            >
              <X aria-hidden="true" className="size-4" />
            </button>
            <span className={`${UI_TEXT} min-w-0 flex-1 truncate font-medium`}>
              {tLibrary("selection.count", { count: selected.length })}
            </span>
            {!allSelected && (
              <button
                type="button"
                onClick={() => setSelected(visible.map((photo) => photo.id))}
                className={cn(
                  UI_TEXT,
                  FOCUS_RING,
                  "min-h-11 shrink-0 cursor-pointer px-2 text-text-muted hover:text-text",
                )}
              >
                {t("libraryDemo.selectAll")}
              </button>
            )}
            {/* The actions wrap under the count on narrow screens; their popovers open above them. */}
            <div
              ref={actionsRef}
              onBlur={onActionsBlur}
              className="relative ml-auto flex shrink-0 gap-1"
            >
              {MENUS.map((id) => {
                const isOpen = menu === id;
                return (
                  <button
                    key={id}
                    ref={(node) => {
                      menuButtonRefs.current[id] = node ?? undefined;
                    }}
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={isOpen ? `${menuId}-${id}` : undefined}
                    onClick={() => setMenu(isOpen ? null : id)}
                    className={cn(
                      UI_TEXT,
                      FOCUS_RING,
                      "min-h-11 cursor-pointer px-3 font-medium transition-colors duration-300",
                      id === "move"
                        ? "bg-text text-bg"
                        : "border border-border hover:border-text",
                      id !== "move" && isOpen && "border-text",
                    )}
                  >
                    {tGrid(MENU_LABEL[id], { count: selected.length })}
                  </button>
                );
              })}
              {menu === "move" && (
                <ul id={`${menuId}-move`} className={POPOVER_CLASS}>
                  {FOLDERS.filter((id) => id !== folder).map((id) => (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => moveTo(id)}
                        className={cn(
                          UI_TEXT,
                          FOCUS_RING,
                          "flex min-h-11 w-full cursor-pointer items-center gap-1.5 px-2 text-left hover:bg-fg-1",
                        )}
                      >
                        <Folder
                          aria-hidden="true"
                          className="size-3.5 shrink-0"
                        />
                        <span className="truncate">
                          {tLibrary("move.submitTo", {
                            folder: folderName(id),
                          })}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {(menu === "edit" || menu === "delete") && (
                <div
                  id={`${menuId}-${menu}`}
                  role="note"
                  className={cn(POPOVER_CLASS, "w-64 p-4")}
                >
                  <p className="text-sm! font-medium text-text">
                    {menu === "edit"
                      ? t("libraryDemo.edit.title")
                      : t("libraryDemo.delete.title")}
                  </p>
                  <p className="mt-1.5 text-sm! leading-relaxed text-text-muted">
                    {menu === "edit"
                      ? t("libraryDemo.edit.body")
                      : t("libraryDemo.delete.body")}
                  </p>
                </div>
              )}
            </div>
          </>
        ) : (
          <p className={`${UI_MUTED} px-1.5`}>
            {status || t("libraryDemo.hint")}
          </p>
        )}
      </div>
      {/* Announces each move; the visible copy above changes with the selection. */}
      <p aria-live="polite" className="sr-only">
        {status}
      </p>
    </div>
  );
}
