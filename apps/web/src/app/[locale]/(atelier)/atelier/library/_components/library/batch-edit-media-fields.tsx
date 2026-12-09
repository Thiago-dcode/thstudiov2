"use client";

import type { CategoryBase } from "@repo/common-lib/types/category";
import type { LocationInput } from "@repo/common-lib/types/location";
import type { UpdateManyMediaFields } from "@repo/common-lib/types/media";
import { Input } from "@repo/ui/components/shadcn/input";
import { cn } from "@repo/ui/lib/utils";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LocationAutocomplete } from "@/modules/locations/components/location-autocomplete";
import { featureToLocationInput } from "@/modules/locations/location-input";
import { MediaCategoriesPicker } from "@/modules/media/components/media-categories-picker";
import { MEDIA_TITLE_MAX } from "@/modules/media/schemas/media-shemas";

type FieldMode = "keep" | "set" | "remove";
type Visibility = "keep" | "public" | "private";

/** One line of the change summary; each dialog words it (`summary.<key>` in its own namespace). */
export type BatchEditChangeKey =
  | "titleSet"
  | "titleRemoved"
  | "categoriesSet"
  | "categoriesRemoved"
  | "locationSet"
  | "locationRemoved"
  | "visibilityPublic"
  | "visibilityPrivate";

/** Longest value quoted in the change summary, so one long title can't bury the other lines. */
const SUMMARY_VALUE_MAX = 40;

const shorten = (value: string) =>
  value.length > SUMMARY_VALUE_MAX
    ? `${value.slice(0, SUMMARY_VALUE_MAX).trimEnd()}…`
    : value;

/** Focuses the input a field just revealed, waiting if it is still loading its options. */
function focusRevealedInput(container: HTMLElement) {
  const input = container.querySelector("input:not([type='radio'])");
  if (!(input instanceof HTMLInputElement)) return;
  if (!input.disabled) {
    input.focus();
    return;
  }
  const origin = document.activeElement;
  const observer = new MutationObserver(() => {
    if (input.disabled) return;
    observer.disconnect();
    // Only if the user is still where they were: never pull focus out of another field.
    if (document.activeElement === origin) input.focus();
  });
  observer.observe(input, { attributes: true, attributeFilter: ["disabled"] });
}

/**
 * One field of the batch edit: a native radio group styled as a segmented control, and under it
 * whatever the chosen mode needs. Choosing `set` moves focus into its input, except while arrowing
 * through the options (that would stop the arrows from ever getting past it); Enter does it then.
 */
function FieldModeControl<T extends string>({
  legend,
  value,
  options,
  onChange,
  hint,
  children,
}: {
  legend: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (next: T) => void;
  /** What the chosen mode will do. */
  hint?: string;
  /** The input the `set` mode reveals. */
  children?: ReactNode;
}) {
  const name = useId();
  const hintId = `${name}-hint`;
  const fieldRef = useRef<HTMLFieldSetElement>(null);
  const arrowing = useRef(false);

  const select = (next: T) => {
    // Rendered synchronously so the input exists while this is still the user's gesture (iOS only
    // opens the keyboard then).
    flushSync(() => onChange(next));
    if (next === "set" && !arrowing.current && fieldRef.current) {
      focusRevealedInput(fieldRef.current);
    }
  };

  return (
    <fieldset
      ref={fieldRef}
      className="min-w-0"
      aria-describedby={hint ? hintId : undefined}
    >
      <legend className="mb-2 text-sm font-medium text-text">{legend}</legend>
      <div
        className="grid auto-cols-fr grid-flow-col border border-border-em"
        onPointerDown={() => {
          arrowing.current = false;
        }}
        onKeyDown={(e) => {
          arrowing.current = e.key.startsWith("Arrow");
          if (e.key === "Enter" && value === "set" && fieldRef.current) {
            e.preventDefault();
            focusRevealedInput(fieldRef.current);
          }
        }}
      >
        {options.map((option, index) => {
          const checked = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                "relative flex h-11 min-w-0 cursor-pointer select-none items-center justify-center px-2 text-center text-sm text-text-muted transition-colors hover:text-text has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-inset has-[:focus-visible]:ring-text",
                index > 0 && "border-l border-border-em",
                checked &&
                  "bg-fg-1 font-medium text-text shadow-[inset_0_-2px_0_var(--color-text)]",
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={checked}
                onChange={() => select(option.value)}
                className="sr-only"
              />
              <span className="truncate">{option.label}</span>
            </label>
          );
        })}
      </div>
      {children && <div className="mt-3">{children}</div>}
      {hint && (
        <span
          id={hintId}
          className="mt-2 block text-xs leading-relaxed text-text-muted"
        >
          {hint}
        </span>
      )}
    </fieldset>
  );
}

/**
 * The four batch-edit fields (title, categories, location, visibility), what they add up to as an
 * `update`, which `set` fields still lack a value, and the change summary. `describe` words each
 * summary line, so every dialog names its own scope (a count, a folder).
 */
export function useBatchEditMediaFields(
  describe: (key: BatchEditChangeKey, values: { value?: string }) => string,
) {
  const [title, setTitle] = useState<{ mode: FieldMode; value: string }>({
    mode: "keep",
    value: "",
  });
  const [categories, setCategories] = useState<{
    mode: FieldMode;
    value: CategoryBase[];
  }>({ mode: "keep", value: [] });
  const [location, setLocation] = useState<{
    mode: FieldMode;
    value: LocationInput | null;
  }>({ mode: "keep", value: null });
  const [visibility, setVisibility] = useState<Visibility>("keep");

  const newTitle = title.value.trim();
  // `set` with nothing entered is never read as "remove": it blocks Apply instead.
  const missing = {
    title: title.mode === "set" && !newTitle,
    categories: categories.mode === "set" && categories.value.length === 0,
    location: location.mode === "set" && !location.value,
  };

  const update: UpdateManyMediaFields = {};
  const changes: { key: string; text: string }[] = [];
  if (title.mode === "set" && newTitle) {
    update.title = newTitle;
    changes.push({
      key: "title",
      text: describe("titleSet", { value: shorten(newTitle) }),
    });
  } else if (title.mode === "remove") {
    update.title = "";
    changes.push({ key: "title", text: describe("titleRemoved", {}) });
  }
  if (categories.mode === "set" && categories.value.length > 0) {
    update.category_ids = categories.value.map((category) => category.id);
    const names = categories.value.map((category) => category.name).join(", ");
    changes.push({
      key: "categories",
      text: describe("categoriesSet", { value: shorten(names) }),
    });
  } else if (categories.mode === "remove") {
    update.category_ids = [];
    changes.push({
      key: "categories",
      text: describe("categoriesRemoved", {}),
    });
  }
  if (location.mode === "set" && location.value) {
    update.location = location.value;
    changes.push({
      key: "location",
      text: describe("locationSet", {
        value: shorten(location.value.formatted),
      }),
    });
  } else if (location.mode === "remove") {
    update.location = null;
    changes.push({ key: "location", text: describe("locationRemoved", {}) });
  }
  if (visibility !== "keep") {
    update.is_active = visibility === "public";
    changes.push({
      key: "visibility",
      text: describe(
        visibility === "public" ? "visibilityPublic" : "visibilityPrivate",
        {},
      ),
    });
  }

  return {
    fields: {
      title,
      setTitle,
      categories,
      setCategories,
      location,
      setLocation,
      visibility,
      setVisibility,
      missing,
    },
    update,
    missing,
    changes,
  };
}

type BatchEditMediaFieldsState = ReturnType<
  typeof useBatchEditMediaFields
>["fields"];

/** The four fields' Keep / Set / Remove controls, with the inputs `set` reveals. */
export function BatchEditMediaFields({
  fields,
}: {
  fields: BatchEditMediaFieldsState;
}) {
  const t = useTranslations("atelier.media.batchEdit");
  const titleId = useId();
  const {
    title,
    setTitle,
    categories,
    setCategories,
    location,
    setLocation,
    visibility,
    setVisibility,
    missing,
  } = fields;

  const modeOptions: { value: FieldMode; label: string }[] = [
    { value: "keep", label: t("modes.keep") },
    { value: "set", label: t("modes.set") },
    { value: "remove", label: t("modes.remove") },
  ];

  return (
    <>
      <FieldModeControl
        legend={t("fields.title")}
        value={title.mode}
        options={modeOptions}
        onChange={(mode) => setTitle((prev) => ({ ...prev, mode }))}
        hint={
          title.mode === "set"
            ? t(missing.title ? "missing.title" : "hints.titleSet")
            : title.mode === "remove"
              ? t("hints.titleRemove")
              : undefined
        }
      >
        {title.mode === "set" && (
          <>
            <label htmlFor={titleId} className="sr-only">
              {t("titleInputLabel")}
            </label>
            <Input
              id={titleId}
              value={title.value}
              onChange={(e) => setTitle({ mode: "set", value: e.target.value })}
              maxLength={MEDIA_TITLE_MAX}
              placeholder={t("titlePlaceholder")}
              autoComplete="off"
            />
          </>
        )}
      </FieldModeControl>

      <FieldModeControl
        legend={t("fields.categories")}
        value={categories.mode}
        options={modeOptions}
        onChange={(mode) => setCategories((prev) => ({ ...prev, mode }))}
        hint={
          categories.mode === "set"
            ? t(
                missing.categories
                  ? "missing.categories"
                  : "hints.categoriesSet",
              )
            : categories.mode === "remove"
              ? t("hints.categoriesRemove")
              : undefined
        }
      >
        {categories.mode === "set" && (
          <div className="[&_[data-slot=input-group]]:h-11">
            <MediaCategoriesPicker
              selected={categories.value}
              onChange={(value) => setCategories({ mode: "set", value })}
              positionerClassName="z-[110]"
            />
            {/* Until something is picked the line below asks for it, so the replace rule goes here. */}
            {missing.categories && (
              <span className="mt-2 block text-xs leading-relaxed text-text-muted">
                {t("hints.categoriesSet")}
              </span>
            )}
          </div>
        )}
      </FieldModeControl>

      <FieldModeControl
        legend={t("fields.location")}
        value={location.mode}
        options={modeOptions}
        onChange={(mode) => setLocation((prev) => ({ ...prev, mode }))}
        hint={
          location.mode === "set"
            ? t(missing.location ? "missing.location" : "hints.locationSet")
            : location.mode === "remove"
              ? t("hints.locationRemove")
              : undefined
        }
      >
        {location.mode === "set" && (
          <div className="[&_[data-slot=input-group]]:h-11">
            <LocationAutocomplete
              id="batch-media-location"
              label={t("locationInputLabel")}
              labelClassName="sr-only"
              placeholder={t("locationPlaceholder")}
              selectedLabel={location.value?.formatted}
              onSelect={(feature) => {
                // An unusable pick is ignored — it must never read as "remove".
                const value = featureToLocationInput(feature);
                if (value) setLocation({ mode: "set", value });
              }}
              onClear={() => setLocation({ mode: "set", value: null })}
              positionerClassName="z-[110]"
            />
          </div>
        )}
      </FieldModeControl>

      <FieldModeControl<Visibility>
        legend={t("fields.visibility")}
        value={visibility}
        options={[
          { value: "keep", label: t("modes.keep") },
          { value: "public", label: t("modes.public") },
          { value: "private", label: t("modes.private") },
        ]}
        onChange={setVisibility}
        hint={
          visibility === "public"
            ? t("hints.visibilityPublic")
            : visibility === "private"
              ? t("hints.visibilityPrivate")
              : undefined
        }
      />
    </>
  );
}
