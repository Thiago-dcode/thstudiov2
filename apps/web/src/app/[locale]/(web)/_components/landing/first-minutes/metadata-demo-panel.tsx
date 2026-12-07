"use client";

import { cn } from "@repo/ui/lib/utils";
import { Loader2, Sparkles } from "lucide-react";
import NextImage from "next/image";
import { type ReactNode, useEffect, useRef, useState } from "react";

export type MetadataVariation = {
  title: string;
  description: string;
  alt: string;
  filename: string;
  categories: string[];
};

export type MetadataDemoCopy = {
  /** Accessible name of the whole demo. */
  label: string;
  imageAlt: string;
  generate: string;
  again: string;
  generating: string;
  empty: string;
  fields: {
    title: string;
    description: string;
    alt: string;
    filename: string;
    categories: string;
  };
};

/** The photo the demo "reads". */
const IMAGE_SRC = "/images/happy-dog.webp";
/**
 * Half the step's visual column on tablet and up (capped where the section stops growing), the
 * full width on phones.
 */
const IMAGE_SIZES =
  "(min-width: 1536px) 500px, (min-width: 1280px) 30vw, (min-width: 768px) 50vw, 100vw";
/** How long the fake generation "thinks" before showing a result. */
const FAKE_DELAY_MS = 1000;

const FIELD_LABEL_CLASS =
  "text-[0.6875rem]! font-medium uppercase tracking-[0.16em] text-text-muted";

/**
 * Once the first press starts, every layer of the result area (loading lines and all results)
 * shares one grid cell, so the area is as tall as the tallest result and nothing moves when one
 * replaces another. Before that only the one-line empty text is there, so a phone doesn't show a
 * tall blank area; the area grows on the press itself, which doesn't count as layout shift.
 */
const LAYER_CLASS = "[grid-area:1/1]";

/**
 * The photo, large, over a blurred copy of itself, next to a button that "generates" its
 * metadata. Each press shows a short fake loading, then the next fixed result, looping. Every
 * result is rendered up front and stacked; only the active one is visible. A visually hidden live
 * region announces each new result to screen readers.
 */
export function MetadataDemoPanel({
  copy,
  variations,
}: {
  copy: MetadataDemoCopy;
  variations: MetadataVariation[];
}) {
  /** The result on show; null until the first press. */
  const [index, setIndex] = useState<number | null>(null);
  const [pending, setPending] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  const generate = () => {
    if (pending || !variations.length) return;
    setPending(true);
    timerRef.current = setTimeout(() => {
      setIndex((current) =>
        current === null ? 0 : (current + 1) % variations.length,
      );
      setPending(false);
    }, FAKE_DELAY_MS);
  };

  const result = index === null ? null : variations[index];
  /** True from the first press on: the stacked result layers are mounted. */
  const started = pending || result !== null;

  return (
    <div
      role="group"
      aria-label={copy.label}
      className="grid border border-border bg-fg tablet:grid-cols-2"
    >
      <div className="relative aspect-square overflow-hidden tablet:aspect-auto tablet:min-h-[28rem]">
        <NextImage
          src={IMAGE_SRC}
          alt=""
          aria-hidden="true"
          fill
          sizes={IMAGE_SIZES}
          className="scale-110 object-cover opacity-70 blur-2xl"
        />
        <div className="absolute inset-4 tablet:inset-6">
          <NextImage
            src={IMAGE_SRC}
            alt={copy.imageAlt}
            fill
            sizes={IMAGE_SIZES}
            className="object-contain"
          />
        </div>
      </div>

      <div className="flex flex-col gap-5 p-5 tablet:p-6">
        <button
          type="button"
          onClick={generate}
          aria-disabled={pending}
          className={cn(
            "flex min-h-11 cursor-pointer items-center justify-center gap-2 bg-text px-4 text-sm! font-medium text-bg outline-none transition-opacity duration-300 hover:opacity-90 focus-visible:ring-2 focus-visible:ring-text focus-visible:ring-offset-2 focus-visible:ring-offset-fg",
            pending && "cursor-progress opacity-80",
          )}
        >
          {pending ? (
            <Loader2
              aria-hidden="true"
              className="size-4 motion-safe:animate-spin"
            />
          ) : (
            <Sparkles aria-hidden="true" className="size-4" />
          )}
          {pending ? copy.generating : result ? copy.again : copy.generate}
        </button>

        <div className="grid">
          {!started && (
            <p className="text-sm! italic text-text-muted">{copy.empty}</p>
          )}
          {started && (
            <ResultSkeleton
              className={cn(LAYER_CLASS, !pending && "invisible")}
            />
          )}
          {started &&
            variations.map((variation, i) => {
              const isActive = !pending && i === index;
              return (
                <dl
                  key={variation.filename}
                  className={cn(
                    LAYER_CLASS,
                    "flex flex-col gap-3 tablet:gap-4",
                    isActive
                      ? "motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-500"
                      : "invisible",
                  )}
                >
                  <Field label={copy.fields.title}>
                    <span className="text-base! font-medium leading-snug">
                      {variation.title}
                    </span>
                  </Field>
                  <Field label={copy.fields.description}>
                    {variation.description}
                  </Field>
                  <Field label={copy.fields.alt}>{variation.alt}</Field>
                  <Field label={copy.fields.filename}>
                    <span className="break-all font-mono text-xs!">
                      {variation.filename}
                    </span>
                  </Field>
                  <Field label={copy.fields.categories}>
                    <span className="flex flex-wrap gap-1.5">
                      {variation.categories.map((name) => (
                        <span
                          key={name}
                          className="border border-border-em px-2 py-0.5 text-xs!"
                        >
                          {name}
                        </span>
                      ))}
                    </span>
                  </Field>
                </dl>
              );
            })}
        </div>
        {/* Announces the new result once it is on screen; silent while loading. */}
        <p aria-live="polite" className="sr-only">
          {!pending && result ? `${result.title}. ${result.description}` : ""}
        </p>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-t border-border pt-2.5 tablet:pt-3">
      <dt className={FIELD_LABEL_CLASS}>{label}</dt>
      <dd className="text-sm! leading-relaxed text-text">{children}</dd>
    </div>
  );
}

/** Placeholder lines while the fake generation runs. */
function ResultSkeleton({ className }: { className?: string }) {
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-4", className)}>
      {["w-3/4", "w-full", "w-5/6", "w-1/2"].map((width) => (
        <div
          key={width}
          className="flex flex-col gap-2 border-t border-border pt-3"
        >
          <span className="h-2 w-16 bg-fg-1 motion-safe:animate-pulse" />
          <span className={`h-3 ${width} bg-fg-1 motion-safe:animate-pulse`} />
        </div>
      ))}
    </div>
  );
}
