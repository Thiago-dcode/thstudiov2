"use client";

import { cn } from "@repo/ui/lib/utils";
import { Info } from "lucide-react";
import {
  type FocusEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";

/**
 * The quiet "About this demo" link above every step's demo: a popover saying the demo is only a
 * taste and the real feature has more. Opens on click or tap; a tap outside, tabbing away, Escape
 * or the link again closes it (Escape returns focus to the link).
 */
export function DemoNote({
  label,
  title,
  body,
}: {
  label: string;
  title: string;
  body: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popoverId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!rootRef.current?.contains(event.relatedTarget as Node | null)) {
      setOpen(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    buttonRef.current?.focus();
    setOpen(false);
  };

  return (
    <div
      ref={rootRef}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
      className="relative flex justify-end"
    >
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={open ? popoverId : undefined}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          // Set like the steps' time labels (`TIME_CLASS`), one size smaller.
          "-my-2 flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 text-[0.625rem]! font-medium uppercase tracking-[0.24em] text-text-muted outline-none transition-colors duration-300 hover:text-text focus-visible:ring-2 focus-visible:ring-text focus-visible:ring-offset-2 focus-visible:ring-offset-bg",
          open && "text-text",
        )}
      >
        <Info aria-hidden="true" strokeWidth={1.5} className="size-3.5" />
        {label}
      </button>
      {open && (
        <div
          id={popoverId}
          role="note"
          className="absolute right-0 top-full z-40 mt-1 w-72 max-w-full border border-border-em bg-bg p-4 text-left shadow-(--shadow-strong) motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-300"
        >
          <p className="text-sm! font-medium text-text">{title}</p>
          <p className="mt-1.5 text-sm! leading-relaxed text-text-muted">
            {body}
          </p>
        </div>
      )}
    </div>
  );
}
