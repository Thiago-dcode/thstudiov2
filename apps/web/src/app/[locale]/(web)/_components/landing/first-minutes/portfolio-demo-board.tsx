"use client";

import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { Button } from "@repo/ui/components/shadcn/button";
import { cn } from "@repo/ui/lib/utils";
import { GripVertical } from "lucide-react";
import NextImage from "next/image";
import { type CSSProperties, useId } from "react";
import { type DemoLayout, useFirstMinutes } from "./first-minutes-context";
import type { PortfolioDemoPhoto } from "./portfolio-demo.data";

export type PortfolioDemoCopy = {
  /** Accessible name of the whole demo. */
  label: string;
  hint: string;
  layout: string;
  layouts: Record<DemoLayout, string>;
  /** "Reorder photo {number}". */
  dragLabel: string;
  /** "Photo {number}". */
  photoLabel: string;
};

const LAYOUTS: DemoLayout[] = ["masonry", "uniform", "columns"];

/**
 * The three portfolio layouts, after the real ones in `packages/ui/.../gallery-grid.css`:
 * masonry keeps each photo's shape in justified rows, uniform puts every photo whole in an equal
 * square, columns crops every photo to a square in a fixed number of columns.
 *
 * Every layout takes about the same height, so switching never makes the board grow. All sizes
 * follow the board's own width (it is an `@container`), not the screen's: 3 columns below `@lg`,
 * 4 from it. The 12 photos' ratios add up to 13 (6 at 2:3, 6 at 3:2), so a masonry row of 30cqw
 * wraps into ~4 rows (≈1.3x the width, like 4 rows of 3 squares) and 22cqw into ~3 rows (≈0.75x,
 * like 3 rows of 4). Step 4 uses the same rows (`showcase-demo-view.tsx`): change both together.
 */
const GRID_CLASS: Record<DemoLayout, string> = {
  // Gaps mirror `.layout-masonry`. The ::after filler soaks up the last row's spare width, as in
  // the real layout, so a lone last photo keeps its shape instead of stretching across the row.
  masonry:
    "flex flex-wrap gap-(--size-base) tablet:gap-(--size-sm) [--row:30cqw] @lg:[--row:22cqw] after:grow-[1000000] after:basis-0 after:content-['']",
  uniform: "grid grid-cols-3 gap-2 @lg:grid-cols-4",
  columns: "grid grid-cols-3 gap-1.5 @lg:grid-cols-4",
};

const fill = (template: string, number: number) =>
  template.replace("{number}", String(number));

/**
 * Photos to drag into order, shown in the layout picked above them. The order and layout live in
 * `FirstMinutesProvider`, so step 4 shows them published. Nothing is saved.
 */
export function PortfolioDemoBoard({
  copy,
  photos,
}: {
  copy: PortfolioDemoCopy;
  photos: PortfolioDemoPhoto[];
}) {
  const { portfolio, navigation } = useFirstMinutes();
  const { order, setOrder, layout, setLayout } = portfolio;
  const dndId = useId();
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const byId = new Map(photos.map((photo) => [photo.id, photo]));
  const numberOf = new Map(photos.map((photo, i) => [photo.id, i + 1]));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setOrder((ids) =>
      arrayMove(
        ids,
        ids.indexOf(String(active.id)),
        ids.indexOf(String(over.id)),
      ),
    );
  };

  return (
    <div
      role="group"
      aria-label={copy.label}
      className="@container flex flex-col gap-4 border border-border bg-fg p-4 tablet:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <fieldset className="flex items-center gap-3">
          <legend className="sr-only">{copy.layout}</legend>
          {LAYOUTS.map((name) => (
            <button
              key={name}
              type="button"
              aria-pressed={layout === name}
              onClick={() => setLayout(name)}
              className={cn(
                "min-h-11 cursor-pointer border-b px-1 text-sm! outline-none transition-colors duration-300 focus-visible:ring-2 focus-visible:ring-text",
                layout === name
                  ? "border-text font-medium text-text"
                  : "border-transparent text-text-muted hover:text-text",
              )}
            >
              {copy.layouts[name]}
            </button>
          ))}
        </fieldset>
        <p className="text-sm! italic text-text-muted">{copy.hint}</p>
      </div>

      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
      >
        <SortableContext items={order} strategy={rectSortingStrategy}>
          <ul className={GRID_CLASS[layout]}>
            {order.map((id) => {
              const photo = byId.get(id);
              if (!photo) return null;
              const number = numberOf.get(id) ?? 0;
              return (
                <SortablePhoto
                  key={id}
                  photo={photo}
                  layout={layout}
                  alt={fill(copy.photoLabel, number)}
                  dragLabel={fill(copy.dragLabel, number)}
                />
              );
            })}
          </ul>
        </SortableContext>
      </DndContext>

      <Button
        size={"sm"}
        onClick={() => {
          navigation.goToDemo("showcase");
        }}
        className="px-8 self-end"
      >
        See result
      </Button>
    </div>
  );
}

function SortablePhoto({
  photo,
  layout,
  alt,
  dragLabel,
}: {
  photo: PortfolioDemoPhoto;
  layout: DemoLayout;
  alt: string;
  dragLabel: string;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: photo.id });

  // Masonry: justified rows like the real layout. Each tile's width grows with its ratio, so
  // every photo in a row shares one height and keeps its shape.
  const masonryStyle: CSSProperties =
    layout === "masonry"
      ? {
          flexGrow: photo.ratio * 100,
          flexBasis: `calc(var(--row) * ${photo.ratio})`,
          aspectRatio: String(photo.ratio),
          // Same safety cap as the real layout.
          maxHeight: "calc(var(--row) * 1.75)",
        }
      : {};

  return (
    <li
      ref={setNodeRef}
      style={{
        ...masonryStyle,
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={cn(
        "relative min-w-0 motion-reduce:transition-none!",
        layout !== "masonry" && "aspect-square",
        layout === "uniform" && "bg-bg p-2",
        isDragging && "z-20 opacity-70 shadow-(--shadow-strong)",
      )}
    >
      <span className="relative block h-full w-full overflow-hidden">
        <NextImage
          src={photo.url}
          alt={alt}
          fill
          sizes="(min-width: 1280px) 25vw, (min-width: 768px) 35vw, 60vw"
          className={layout === "uniform" ? "object-contain" : "object-cover"}
        />
      </span>
      {/* Only the handle starts a drag, so touching a photo never blocks page scrolling. */}
      <button
        type="button"
        ref={setActivatorNodeRef}
        aria-label={dragLabel}
        className="group/handle absolute left-0 top-0 flex size-11 cursor-grab touch-none items-start justify-start p-1 outline-none active:cursor-grabbing"
        {...attributes}
        {...listeners}
      >
        {/* 44px touch target, small visible grip. */}
        <span className="flex size-7 items-center justify-center bg-bg/85 text-text group-focus-visible/handle:ring-2 group-focus-visible/handle:ring-text">
          <GripVertical aria-hidden="true" className="size-4" />
        </span>
      </button>
    </li>
  );
}
