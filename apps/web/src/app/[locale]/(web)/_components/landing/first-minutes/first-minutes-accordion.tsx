"use client";

import { cn } from "@repo/ui/lib/utils";
import { Plus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import {
  SECTION_WIDTH_CLASS,
  STEP_BODY_CLASS,
  StepDemoBlock,
  StepDescription,
  StepNumber,
  StepScreenshot,
  type StepsProps,
  TIME_CLASS,
} from "./first-minutes.shared";
import { useFirstMinutes } from "./first-minutes-context";

/** Height of the fixed site header: a step header above this line is hidden behind it. */
const SITE_HEADER_PX = 80;

/**
 * Phone layout: an accordion, one hairline row per step (time + title), one step open at a time.
 * Opening a step shows its copy and demo under the row; the first step starts open. Every step's
 * panel is in the server HTML (closed ones `hidden`), so crawlers get all the copy, as with the
 * scrubber. Follows the WAI-ARIA accordion pattern: each title is a heading wrapping a button with
 * `aria-expanded` / `aria-controls`.
 */
export function FirstMinutesAccordion({ steps, demos, demoNote }: StepsProps) {
  /** The open step, or null when the visitor closed them all. */
  const [open, setOpen] = useState<number | null>(0);
  const itemRefs = useRef<(HTMLLIElement | null)[]>([]);
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const baseId = useId();
  const { register } = useFirstMinutes().navigation;

  /**
   * Opens a step and, on the next frame (once the panel above has collapsed), brings its row into
   * view. `force` (a demo sending the visitor here) always scrolls and moves focus to the row, as
   * the button that was pressed is now hidden; a tap on a row only scrolls when
   * the row ended up behind the site header.
   */
  const openStep = (index: number, force: boolean) => {
    setOpen(index);
    requestAnimationFrame(() => {
      const item = itemRefs.current[index];
      if (!item) return;
      if (!force && item.getBoundingClientRect().top >= SITE_HEADER_PX) return;
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)")
        .matches;
      item.scrollIntoView({
        block: "start",
        // "instant", not "auto": the page sets `scroll-behavior: smooth` globally.
        behavior: smooth ? "smooth" : "instant",
      });
      if (force) buttonRefs.current[index]?.focus({ preventScroll: true });
    });
  };

  // Lets a step's demo send the visitor to another step (step 4's "Edit portfolio" → step 3).
  // `openStep` only touches refs and a state setter, so the registered one stays valid. The
  // cleanup unregisters it when this layout unmounts (see `register` in the provider).
  useEffect(
    () =>
      register((demo) => {
        const index = steps.findIndex((step) => step.demo === demo);
        if (index >= 0) openStep(index, true);
      }),
    [register, steps],
  );

  if (!steps.length) return null;

  return (
    <ol className={cn(SECTION_WIDTH_CLASS, "border-b border-border")}>
      {steps.map((step, index) => {
        const isOpen = index === open;
        const buttonId = `${baseId}-step-${index}`;
        const panelId = `${baseId}-panel-${index}`;
        return (
          <li
            key={step.time}
            ref={(node) => {
              itemRefs.current[index] = node;
            }}
            className="scroll-mt-24 border-t border-border"
          >
            <h3 className="m-0!">
              <button
                ref={(node) => {
                  buttonRefs.current[index] = node;
                }}
                id={buttonId}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() =>
                  isOpen ? setOpen(null) : openStep(index, false)
                }
                className="flex min-h-11 w-full cursor-pointer items-baseline gap-4 py-5 text-left outline-none focus-visible:ring-2 focus-visible:ring-text focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
              >
                <span
                  className={cn(
                    TIME_CLASS,
                    "w-12 transition-colors duration-300",
                    isOpen && "text-text",
                  )}
                >
                  {step.time}
                </span>
                <span className="flex-1 font-serif text-lg font-normal leading-tight tracking-[-0.01em] text-text">
                  <StepNumber index={index} />
                  {step.title}
                </span>
                <Plus
                  aria-hidden="true"
                  strokeWidth={1.5}
                  className={cn(
                    "size-5 shrink-0 self-center text-text-muted transition-transform duration-300 motion-reduce:transition-none",
                    isOpen && "rotate-45 text-text",
                  )}
                />
              </button>
            </h3>
            <section
              id={panelId}
              aria-labelledby={buttonId}
              hidden={!isOpen}
              className="flex flex-col gap-6 pb-8 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-500"
            >
              <p className={STEP_BODY_CLASS}>
                <StepDescription text={step.description} />
              </p>
              {step.demo ? (
                <StepDemoBlock step={step} demos={demos} demoNote={demoNote} />
              ) : (
                <StepScreenshot step={step} />
              )}
            </section>
          </li>
        );
      })}
    </ol>
  );
}
