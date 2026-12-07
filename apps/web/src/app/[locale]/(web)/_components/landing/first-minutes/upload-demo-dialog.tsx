"use client";

import { cn } from "@repo/ui/lib/utils";
import NextImage from "next/image";
import {
  type FocusEvent,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

export type UploadDemoHotspotId =
  | "header"
  | "files"
  | "folder"
  | "compression"
  | "location"
  | "categories"
  | "ai"
  | "upload";

export type UploadDemoFile = { url: string; name: string };

export type UploadDemoCopy = {
  /** Accessible name of the whole mock. */
  label: string;
  hotspots: Record<UploadDemoHotspotId, { title: string; body: string }>;
  /** The real dialog's strings, so the mock reads like it. */
  ui: {
    title: string;
    subtitle: string;
    filesCount: string;
    gridHint: string;
    settingsTitle: string;
    folder: string;
    exampleFolder: string;
    newFolder: string;
    compression: string;
    compressionLevel: string;
    location: string;
    locationPlaceholder: string;
    categories: string;
    exampleCategory: string;
    ai: string;
    aiHint: string;
    upload: string;
    close: string;
  };
};

/**
 * Where a hotspot's popup sits, always next to the part it explains. Phones: full width, under it
 * (or over it, for parts at the bottom of the mock), since on a phone the mock is taller than the
 * screen and a popup pinned to its edge would open out of sight. Tablet and up: beside it.
 */
const PLACEMENT = {
  below:
    "max-tablet:inset-x-0 max-tablet:top-full max-tablet:mt-2 tablet:left-0 tablet:top-full tablet:mt-2 tablet:w-80",
  above:
    "max-tablet:inset-x-0 max-tablet:bottom-full max-tablet:mb-2 tablet:bottom-full tablet:left-0 tablet:mb-2 tablet:w-80",
  left: "max-tablet:inset-x-0 max-tablet:top-full max-tablet:mt-2 tablet:right-full tablet:top-0 tablet:mr-3 tablet:w-72",
} as const;

type Placement = keyof typeof PLACEMENT;

/** The mock's small UI text: it stands in for a dialog, so it stays well below body size. */
const UI_TEXT = "text-[0.6875rem]! leading-snug";
const UI_MUTED = `${UI_TEXT} text-text-muted`;

/**
 * A non-functional drawing of the atelier upload dialog. Each part is a button that opens a popup
 * on mouse hover, keyboard focus or tap. Escape, tabbing away, the popup's × (phones), tapping the
 * same part again or tapping anywhere outside the open part closes it. Every popup's copy is in
 * the server HTML (closed ones `hidden`).
 */
export function UploadDemoDialog({
  copy,
  files,
}: {
  copy: UploadDemoCopy;
  files: UploadDemoFile[];
}) {
  const [open, setOpen] = useState<UploadDemoHotspotId | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  /** The last press on a hotspot: its pointer type, and whether its popup was already open. */
  const pressRef = useRef<{ pointerType: string; wasOpen: boolean } | null>(
    null,
  );
  const baseId = useId();

  // A tap anywhere but a hotspot (or its popup) closes the popup. iOS Safari doesn't focus a
  // tapped button, so blur alone would leave it open there.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest?.("[data-upload-demo-hotspot]")) setOpen(null);
    };
    // Escape closes it wherever focus is: a popup opened by hover must be dismissable without
    // moving the pointer (WCAG 1.4.13).
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const close = (id: UploadDemoHotspotId) =>
    setOpen((current) => (current === id ? null : current));

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && open) {
      event.stopPropagation();
      setOpen(null);
    }
  };

  /** One explained part of the dialog: `n` is its visible marker number. */
  const hotspot = (
    id: UploadDemoHotspotId,
    n: number,
    placement: Placement,
    children: ReactNode,
    className?: string,
  ) => {
    const isOpen = open === id;
    const popupId = `${baseId}-${id}`;
    const { title, body } = copy.hotspots[id];
    const ifMouse = (action: () => void) => (event: PointerEvent) => {
      if (event.pointerType === "mouse") action();
    };
    const onBlur = (event: FocusEvent) => {
      if (!rootRef.current?.contains(event.relatedTarget as Node | null)) {
        close(id);
      }
    };
    // Captured before focus (Android focuses on press, which already opens the popup), so a tap
    // on an open part closes it instead of reopening it.
    const onPress = (event: PointerEvent) => {
      pressRef.current = { pointerType: event.pointerType, wasOpen: isOpen };
    };
    const onClick = () => {
      const press = pressRef.current;
      pressRef.current = null;
      const isTouch = press !== null && press.pointerType !== "mouse";
      if (isTouch && press.wasOpen) {
        close(id);
        return;
      }
      setOpen(id);
      if (!isTouch) return;
      // On a phone the popup can open below the fold: bring it into view.
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)")
        .matches;
      requestAnimationFrame(() =>
        document.getElementById(popupId)?.scrollIntoView({
          block: "nearest",
          behavior: smooth ? "smooth" : "auto",
        }),
      );
    };

    return (
      <div
        data-upload-demo-hotspot=""
        className={cn("relative", isOpen && "z-20", className)}
        onPointerEnter={ifMouse(() => setOpen(id))}
        onPointerLeave={ifMouse(() => close(id))}
      >
        <button
          type="button"
          aria-describedby={popupId}
          aria-expanded={isOpen}
          aria-controls={popupId}
          onPointerDown={onPress}
          onFocus={() => setOpen(id)}
          onBlur={onBlur}
          onClick={onClick}
          className={cn(
            "relative block h-full w-full cursor-pointer text-left outline-none transition-shadow duration-300 focus-visible:ring-2 focus-visible:ring-text",
            isOpen ? "ring-1 ring-text" : "hover:ring-1 hover:ring-border-em",
          )}
        >
          {children}
          <span
            aria-hidden="true"
            className={cn(
              "absolute -right-2 -top-2 z-10 flex size-5 items-center justify-center rounded-full border text-[0.625rem] font-medium tabular-nums transition-colors duration-300",
              isOpen
                ? "border-text bg-text text-bg"
                : "border-border-em bg-bg text-text",
            )}
          >
            {n}
          </span>
        </button>
        <div
          id={popupId}
          hidden={!isOpen}
          // Keeps focus on the hotspot while the popup itself is pressed, so it stays open.
          onPointerDown={(event) => event.preventDefault()}
          className={cn(
            "absolute z-30 border border-border-em bg-bg p-4 text-left shadow-(--shadow-strong) max-tablet:pr-12 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300",
            PLACEMENT[placement],
          )}
        >
          {/* Phones only: a touch target to close, since there is no hover to leave. */}
          <button
            type="button"
            aria-label={copy.ui.close}
            onClick={() => close(id)}
            className="absolute right-0 top-0 flex size-11 items-center justify-center text-text-muted outline-none hover:text-text focus-visible:ring-2 focus-visible:ring-text tablet:hidden"
          >
            <span aria-hidden="true">×</span>
          </button>
          <p className="text-sm! font-medium text-text">{title}</p>
          <p className="mt-1.5 text-sm! leading-relaxed text-text-muted">
            {body}
          </p>
        </div>
      </div>
    );
  };

  /** A fake field: label above, a hairline box with its value (or placeholder) and a chevron. */
  const field = (label: string, value: ReactNode, below?: ReactNode) => (
    <span className="flex flex-col gap-1.5 p-1.5">
      <span className={UI_TEXT}>{label}</span>
      <span
        className={`${UI_MUTED} flex items-center justify-between gap-2 border border-border bg-bg px-2 py-1.5`}
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {value}
        </span>
        <span aria-hidden="true">⌄</span>
      </span>
      {below}
    </span>
  );

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={copy.label}
      onKeyDown={onKeyDown}
      className="relative select-none border border-border bg-fg text-text"
    >
      {hotspot(
        "header",
        1,
        "below",
        <span className="flex items-start justify-between gap-4 px-4 py-3">
          <span className="flex flex-col gap-0.5">
            <span className="text-sm! font-medium">{copy.ui.title}</span>
            <span className={UI_MUTED}>{copy.ui.subtitle}</span>
          </span>
          <span className={`${UI_MUTED} shrink-0 tabular-nums`}>
            {copy.ui.filesCount}
          </span>
        </span>,
        "border-b border-border",
      )}

      <div className="grid gap-3 p-3 tablet:grid-cols-[minmax(0,1fr)_12rem] laptop:grid-cols-[minmax(0,1fr)_13rem]">
        <div className="flex min-w-0 flex-col gap-3">
          {hotspot(
            "files",
            2,
            "below",
            <span className="flex flex-col gap-2 p-1.5">
              <span className={UI_MUTED}>✎ {copy.ui.gridHint}</span>
              <span className="grid grid-cols-4 gap-1.5">
                {files.map((file) => (
                  <span key={file.url} className="flex min-w-0 flex-col gap-1">
                    <span className="relative block aspect-3/4 overflow-hidden bg-bg">
                      <NextImage
                        src={file.url}
                        alt=""
                        fill
                        sizes="(min-width: 1280px) 8vw, (min-width: 768px) 15vw, 22vw"
                        className="object-cover"
                      />
                      <span
                        aria-hidden="true"
                        className="absolute right-1 top-1 flex size-3.5 items-center justify-center bg-bg/80 text-[0.5rem] text-text"
                      >
                        ×
                      </span>
                    </span>
                    <span className={`${UI_MUTED} truncate`}>{file.name}</span>
                  </span>
                ))}
              </span>
            </span>,
          )}
        </div>

        <div className="flex flex-col gap-2 border border-border p-2">
          <p className={`${UI_TEXT} px-1.5 pt-1 font-medium`}>
            {copy.ui.settingsTitle}
          </p>

          {hotspot(
            "folder",
            3,
            "left",
            field(
              copy.ui.folder,
              <span className="truncate text-text">
                {copy.ui.exampleFolder}
              </span>,
              <span className={`${UI_TEXT} font-medium`}>
                + {copy.ui.newFolder}
              </span>,
            ),
          )}

          {hotspot(
            "compression",
            4,
            "left",
            <span className="flex flex-col gap-2 p-1.5">
              <span className="flex items-center justify-between gap-2">
                <span className={UI_TEXT}>{copy.ui.compression}</span>
                <span
                  className={`${UI_TEXT} border border-border px-1.5 font-medium uppercase tracking-wider`}
                >
                  {copy.ui.compressionLevel}
                </span>
              </span>
              <span aria-hidden="true" className="relative block h-3">
                <span className="absolute inset-x-0 top-1/2 h-px bg-border" />
                <span className="absolute left-0 top-1/2 h-px w-3/4 bg-text" />
                <span className="absolute left-3/4 top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-text bg-bg" />
              </span>
            </span>,
          )}

          {hotspot(
            "location",
            5,
            "left",
            field(copy.ui.location, copy.ui.locationPlaceholder),
          )}

          {hotspot(
            "categories",
            6,
            "left",
            field(
              copy.ui.categories,
              <>
                <span className="shrink-0 border border-border-em px-1.5 text-text">
                  {copy.ui.exampleCategory} ×
                </span>
                <span className="truncate">…</span>
              </>,
            ),
          )}

          {hotspot(
            "ai",
            7,
            "left",
            <span className="flex gap-2 p-1.5">
              <span
                aria-hidden="true"
                className="relative mt-0.5 h-3.5 w-6 shrink-0 rounded-full bg-text"
              >
                <span className="absolute right-0.5 top-0.5 size-2.5 rounded-full bg-bg" />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className={`${UI_TEXT} font-medium`}>{copy.ui.ai}</span>
                <span className={UI_MUTED}>{copy.ui.aiHint}</span>
              </span>
            </span>,
          )}
        </div>
      </div>

      <div className="flex gap-2 px-3 pb-3">
        {hotspot(
          "upload",
          8,
          "above",
          <span
            className={`${UI_TEXT} block bg-text py-2 text-center font-medium text-bg`}
          >
            {copy.ui.upload}
          </span>,
          "flex-1",
        )}
        <span
          aria-hidden="true"
          className={`${UI_MUTED} border border-border px-4 py-2`}
        >
          {copy.ui.close}
        </span>
      </div>
    </div>
  );
}
