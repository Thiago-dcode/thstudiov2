import { artistCollectionPath } from "@repo/common-lib/utils/artist-path";
import { cn } from "@repo/ui/lib/utils";
import NextImage from "next/image";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { DemoNote } from "./demo-note";

/** Interactive stand-ins for a screenshot, keyed by a step's `demo`. */
export type StepDemo =
  | "upload"
  | "library"
  | "metadata"
  | "portfolio"
  | "showcase";

export type Step = {
  time: string;
  title: string;
  description: string;
  /** Alt text for the step's screenshot, or the accessible name of its demo. */
  imageAlt: string;
} & (
  | {
      /**
       * File name of the step's screenshot in `public/landing/first-minutes/` (16:10, cropped from
       * the top). Named per step, not picked by position, so adding or removing a step never shifts
       * the images. Must be the same in every locale.
       */
      image: string;
      demo?: never;
    }
  | {
      /** Shows this interactive demo instead of a screenshot. Same in every locale. */
      demo: StepDemo;
      /** Body of the demo's "About this demo" popover: it's a taste, the real feature has more. */
      demoNote?: string;
      image?: never;
    }
);

export type StepsProps = {
  steps: Step[];
  /** The demos' rendered nodes, built on the server (they need its translations). */
  demos: Record<StepDemo, ReactNode>;
  /** Phones: label of the button under each step that moves on to the next one. */
  nextStepLabel: string;
  /** Replaces `nextStepLabel` on the link into the last step (the result). */
  seeResultLabel: string;
  /** The "About this demo" link and its popover title, shared by every step's demo. */
  demoNote: { label: string; title: string };
};

/** A step's demo, with its "About this demo" link above it when the step has a note. */
export function StepDemoBlock({
  step,
  demos,
  demoNote,
  className,
}: {
  step: Step & { demo: StepDemo };
  demos: StepsProps["demos"];
  demoNote: StepsProps["demoNote"];
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      {step.demoNote && (
        <DemoNote
          label={demoNote.label}
          title={demoNote.title}
          body={step.demoNote}
        />
      )}
      {demos[step.demo]}
    </div>
  );
}

/**
 * To change a screenshot, replace the file. Served as-is (`unoptimized`): they are already small
 * WebP files, and going through the optimizer meant its cache (4 h in Next 16, keyed by URL) kept
 * serving the old image after a replace. Don't add a query string to bust it — Next 16 rejects
 * local images with a query unless `images.localPatterns` allows that exact one.
 */
const screenshotSrc = (image: string) => `/landing/first-minutes/${image}`;

/**
 * A real published collection, linked wherever a step's copy has `<link>…</link>`. Prod data: if
 * it's renamed or unpublished this link 404s (it also 404s on local and dev), so update it then.
 */
const EXAMPLE_PATH = artistCollectionPath("thsworld", "lanzarote-2026");

/** Turns `<link>label</link>` in a step description into a link to {@link EXAMPLE_PATH}. */
export function StepDescription({ text }: { text: string }) {
  const match = text.match(/^(.*)<link>(.*)<\/link>(.*)$/);
  if (!match) return text;
  const [, before, label, after] = match;
  return (
    <>
      {before}
      <Link
        href={EXAMPLE_PATH}
        className="whitespace-nowrap font-medium text-text underline underline-offset-4 hover:text-text-muted"
      >
        {label}
      </Link>
      {after}
    </>
  );
}

/** The step's app screenshot: 16:10, hairline frame, cropped from the top. */
export function StepScreenshot({
  step,
  className,
}: {
  step: Step & { image: string };
  className?: string;
}) {
  return (
    <figure
      className={cn(
        "relative aspect-16/10 w-full overflow-hidden border border-border bg-fg",
        className,
      )}
    >
      <NextImage
        src={screenshotSrc(step.image)}
        alt={step.imageAlt}
        fill
        unoptimized
        className="object-cover object-top"
      />
    </figure>
  );
}

/** Screen-reader step number ("1. "), so the list reads in order without a visible counter. */
export function StepNumber({ index }: { index: number }) {
  return <span className="sr-only">{`${index + 1}. `}</span>;
}

/** The step's time marker, set like the editorial metadata labels. */
export const TIME_CLASS =
  "shrink-0 text-xs! font-medium tabular-nums uppercase tracking-[0.24em] text-text-muted";

/** Body copy under a step title. */
export const STEP_BODY_CLASS = "text-base! leading-relaxed text-text-muted";

/** The section's width cap: header and every design share it, so they stay on one column. */
export const SECTION_WIDTH_CLASS =
  "mx-auto w-full max-w-(--breakpoint-desktop)";

/** Hooks a step into the section's scroll-linked fade (see `FirstMinutesSection`). */
export const STEP_FADE_CLASS = "first-minutes-step";
