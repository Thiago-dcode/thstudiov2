"use client";

import { cn } from "@repo/ui/lib/utils";
import {
  type KeyboardEvent,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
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

/**
 * Design 4: scrubber. A line with one dot per timestamp and a handle the visitor drags along it,
 * like scrubbing a video. While dragging, only the nearest dot's time lights up as a preview; the
 * step below changes once the handle is released and snaps onto that dot. Clicking a dot (or anywhere on the line) jumps there. The handle is a
 * `slider` for keyboard and screen readers (arrows, Home, End). Every step's panel is in the server
 * HTML (inactive ones `hidden`), so crawlers get all the copy, as with the tabs.
 */
export function FirstMinutesScrubber({
  steps,
  demos,
  nextStepLabel,
  seeResultLabel,
  demoNote,
}: StepsProps) {
  const [active, setActive] = useState(0);
  /** Handle position (0–1) while dragging; null when resting on a dot. */
  const [dragPos, setDragPos] = useState<number | null>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const sliderRef = useRef<HTMLDivElement>(null);
  const last = steps.length - 1;
  const { register } = useFirstMinutes().navigation;

  // Lets a step's demo send the visitor to another step (step 4's "Edit portfolio" → step 3).
  // `goToStep` only touches refs and a state setter, so the first one registered stays valid. The
  // cleanup unregisters it when this layout unmounts (see `register` in the provider).
  useEffect(
    () =>
      register((demo) => {
        const index = steps.findIndex((step) => step.demo === demo);
        if (index >= 0) goToStep(index);
      }),
    [register, steps],
  );

  if (!steps.length) return null;

  /** Position of a dot on the line, 0–1. */
  const dotPos = (index: number) => (last ? index / last : 0);
  const nearest = (pos: number) => Math.round(pos * last);
  const posFromPointer = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect?.width) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };

  /** The dot the handle would land on: previews the time label while dragging. */
  const target = dragPos === null ? active : nearest(dragPos);
  const handlePos = dragPos ?? dotPos(active);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragPos(posFromPointer(event.clientX));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragPos === null) return;
    setDragPos(posFromPointer(event.clientX));
  };
  const endDrag = () => {
    if (dragPos === null) return;
    setActive(nearest(dragPos));
    setDragPos(null);
  };

  /**
   * The "next step" buttons (under the demo on phones, under the copy from tablet up). The
   * timeline is brought back into view (below the fixed 80px site header), and focus moves to its
   * handle (the button that was pressed is now hidden with its step).
   */
  const goToStep = (index: number) => {
    setActive(index);
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)")
      .matches;
    rootRef.current?.scrollIntoView({
      block: "start",
      behavior: smooth ? "smooth" : "auto",
    });
    sliderRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const next = {
      ArrowRight: active + 1,
      ArrowUp: active + 1,
      ArrowLeft: active - 1,
      ArrowDown: active - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.min(last, Math.max(0, next)));
  };

  return (
    <div
      ref={rootRef}
      className={`${SECTION_WIDTH_CLASS} flex scroll-mt-28 flex-col gap-8 tablet:gap-16`}
    >
      {/* Inset so the time labels centred over the first and last dots stay inside the column. */}
      <div className="px-5 tablet:px-8">
        <div className="relative mb-2 h-4 tablet:mb-3">
          {steps.map((step, index) => (
            <span
              key={step.time}
              aria-hidden="true"
              className={cn(
                TIME_CLASS,
                // Smaller and tighter on phones, so four times sit over the line with air between.
                "absolute top-0 -translate-x-1/2 text-[0.625rem]! tracking-[0.16em] transition-colors duration-300 tablet:text-xs! tablet:tracking-[0.24em]",
                index === target && "text-text",
              )}
              style={{ left: `${dotPos(index) * 100}%` }}
            >
              {step.time}
            </span>
          ))}
        </div>

        {/* The track: 44px tall so the whole line is an easy touch target; the visible line is a
            hairline through its middle. `touch-none` keeps a horizontal drag from scrolling. */}
        <div
          ref={trackRef}
          className="relative h-11 cursor-pointer touch-none select-none"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-border"
          />
          {/* Progress: the stretch of line already "played". */}
          <span
            aria-hidden="true"
            className={cn(
              "absolute left-0 top-1/2 h-px -translate-y-1/2 bg-text",
              dragPos === null &&
                "transition-[width] duration-300 motion-reduce:transition-none",
            )}
            style={{ width: `${handlePos * 100}%` }}
          />
          {steps.map((step, index) => (
            <span
              key={step.time}
              aria-hidden="true"
              className={cn(
                "absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-colors duration-300",
                dotPos(index) <= handlePos ? "bg-text" : "bg-border-em",
              )}
              style={{ left: `${dotPos(index) * 100}%` }}
            />
          ))}
          <div
            ref={sliderRef}
            role="slider"
            tabIndex={0}
            aria-label={steps[active]?.title}
            aria-valuemin={1}
            aria-valuemax={steps.length}
            aria-valuenow={active + 1}
            aria-valuetext={`${steps[active]?.time}, ${steps[active]?.title}`}
            onKeyDown={onKeyDown}
            className={cn(
              "absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border border-text bg-bg shadow-(--shadow-soft) outline-none focus-visible:ring-2 focus-visible:ring-text focus-visible:ring-offset-2 focus-visible:ring-offset-bg active:cursor-grabbing",
              dragPos === null
                ? "transition-[left] duration-300 motion-reduce:transition-none"
                : "scale-110",
            )}
            style={{ left: `${handlePos * 100}%` }}
          />
        </div>
      </div>

      {steps.map((step, index) => (
        <div
          key={step.time}
          hidden={index !== active}
          className="grid gap-6 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-500 tablet:gap-8 laptop:grid-cols-12 laptop:gap-x-10"
        >
          <div className="flex flex-col gap-3 tablet:gap-4 laptop:col-span-5 laptop:pt-2">
            <h3 className="font-serif! text-xl! font-normal! leading-tight! tracking-[-0.01em] tablet:text-2xl! laptop:text-3xl!">
              <StepNumber index={index} />
              {step.title}
            </h3>
            <p className={STEP_BODY_CLASS}>
              <StepDescription text={step.description} />
            </p>
            {/* Tablet and up: a small link to the next step under the copy (phones get the
                full-width button under the demo instead). */}
            {index < last && (
              <button
                type="button"
                onClick={() => goToStep(index + 1)}
                className="hidden w-fit cursor-pointer items-center gap-2 border-b border-border-em pb-0.5 text-sm! font-medium text-text outline-none transition-colors duration-300 hover:border-text focus-visible:ring-2 focus-visible:ring-text focus-visible:ring-offset-2 focus-visible:ring-offset-bg tablet:mt-2 tablet:inline-flex"
              >
                {index + 1 === last ? seeResultLabel : nextStepLabel}
                <span className={TIME_CLASS}>{steps[index + 1]?.time}</span>
                <span aria-hidden="true">→</span>
              </button>
            )}
          </div>
          {step.demo ? (
            <StepDemoBlock
              step={step}
              demos={demos}
              demoNote={demoNote}
              className="laptop:col-span-7"
            />
          ) : (
            <StepScreenshot step={step} className="laptop:col-span-7" />
          )}
          {index < last && (
            <button
              type="button"
              onClick={() => goToStep(index + 1)}
              className="flex min-h-11 cursor-pointer items-center justify-between gap-4 border-t border-border-em pt-3 text-left text-sm! font-medium text-text outline-none transition-colors duration-300 hover:text-text-muted focus-visible:ring-2 focus-visible:ring-text focus-visible:ring-offset-2 focus-visible:ring-offset-bg tablet:hidden"
            >
              <span>
                {index + 1 === last ? seeResultLabel : nextStepLabel}
                <span className={cn(TIME_CLASS, "ml-3")}>
                  {steps[index + 1]?.time}
                </span>
              </span>
              <span aria-hidden="true">→</span>
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
