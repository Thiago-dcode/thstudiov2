"use client";

import { MAX_MEDIA_UPDATE_BATCH } from "@repo/common-lib/constants/limits";
import type { CategoryBase } from "@repo/common-lib/types/category";
import type { LocationInput } from "@repo/common-lib/types/location";
import type { UpdateManyMediaFields } from "@repo/common-lib/types/media";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import { Input } from "@repo/ui/components/shadcn/input";
import { cn } from "@repo/ui/lib/utils";
import { toast } from "@repo/ui/sonner";
import { useTranslations } from "next-intl";
import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useRouter } from "@/i18n/navigation";
import { LocationAutocomplete } from "@/modules/locations/components/location-autocomplete";
import { featureToLocationInput } from "@/modules/locations/location-input";
import { MediaCategoriesPicker } from "@/modules/media/components/media-categories-picker";
import { useMedia } from "@/modules/media/providers/media.provider";
import { useSelectMedia } from "@/modules/media/providers/select-media.provider";
import { MEDIA_TITLE_MAX } from "@/modules/media/schemas/media-shemas";
import {
  draftConflictsWithBatch,
  isUnsavedDraft,
} from "@/modules/media/utils/media-draft";

type FieldMode = "keep" | "set" | "remove";
type Visibility = "keep" | "public" | "private";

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

/** The form lives only while the dialog is open, so every field is back on Keep next time. */
function BatchEditMediaForm({ onClose }: { onClose: () => void }) {
  const t = useTranslations("atelier.media.batchEdit");
  const tGrid = useTranslations("atelier.media.grid");
  const router = useRouter();
  const { updateManyMedia, isUpdatingManyMedia, mediaUploads } = useMedia();
  const { selectedMedia, selectionCount, unSelectAll } = useSelectMedia();
  const titleId = useId();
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

  const count = selectionCount;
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
      text: t("summary.titleSet", { value: shorten(newTitle), count }),
    });
  } else if (title.mode === "remove") {
    update.title = "";
    changes.push({ key: "title", text: t("summary.titleRemoved", { count }) });
  }
  if (categories.mode === "set" && categories.value.length > 0) {
    update.category_ids = categories.value.map((category) => category.id);
    const names = categories.value.map((category) => category.name).join(", ");
    changes.push({
      key: "categories",
      text: t("summary.categoriesSet", { value: shorten(names), count }),
    });
  } else if (categories.mode === "remove") {
    update.category_ids = [];
    changes.push({
      key: "categories",
      text: t("summary.categoriesRemoved", { count }),
    });
  }
  if (location.mode === "set" && location.value) {
    update.location = location.value;
    changes.push({
      key: "location",
      text: t("summary.locationSet", {
        value: shorten(location.value.formatted),
        count,
      }),
    });
  } else if (location.mode === "remove") {
    update.location = null;
    changes.push({
      key: "location",
      text: t("summary.locationRemoved", { count }),
    });
  }
  if (visibility !== "keep") {
    update.is_active = visibility === "public";
    changes.push({
      key: "visibility",
      text: t(
        visibility === "public"
          ? "summary.visibilityPublic"
          : "summary.visibilityPrivate",
        { count },
      ),
    });
  }

  const conflicts = selectedMedia.filter((media) => {
    const upload = mediaUploads.find(
      (entry) => entry.id === media.id || entry.data?.id === media.id,
    );
    return (
      !!upload &&
      isUnsavedDraft(upload) &&
      draftConflictsWithBatch(upload.input, media, update)
    );
  }).length;
  const isOverLimit = count > MAX_MEDIA_UPDATE_BATCH;
  const canApply =
    count > 0 &&
    changes.length > 0 &&
    !Object.values(missing).some(Boolean) &&
    !isOverLimit &&
    !isUpdatingManyMedia;

  const handleApply = async () => {
    if (!canApply) return;
    const media = selectedMedia;
    onClose();
    unSelectAll();
    const result = await updateManyMedia({ media, update });
    if (!result.data) {
      toast.error(
        result.errors?.[0] ??
          result.inputErrors?.["update.title"] ??
          t("failed"),
      );
      return;
    }
    toast.success(t("success", { count: result.data.length }));
    // The server's rows: what a card keeping an unsaved draft compares against, and which media
    // still match the active filters.
    router.refresh();
  };

  const modeOptions: { value: FieldMode; label: string }[] = [
    { value: "keep", label: t("modes.keep") },
    { value: "set", label: t("modes.set") },
    { value: "remove", label: t("modes.remove") },
  ];

  return (
    <>
      <DialogHeader className="shrink-0 border-b border-border px-5 py-4 pr-12 text-left">
        <DialogTitle className="text-lg!">{t("title")}</DialogTitle>
        <DialogDescription className="text-sm!">
          {t("description", { count })}
        </DialogDescription>
      </DialogHeader>

      {/* Only the fields scroll: the summary and the buttons stay in view. */}
      <div className="max-h-[70dvh] min-h-32 shrink space-y-6 overflow-y-auto overscroll-contain px-5 py-5">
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
                onChange={(e) =>
                  setTitle({ mode: "set", value: e.target.value })
                }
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
      </div>

      <div className="shrink-0 space-y-3 border-t border-border px-5 py-4">
        <div
          aria-live="polite"
          className="max-h-36 space-y-2 overflow-y-auto text-xs leading-relaxed"
        >
          {changes.length > 0 ? (
            <ul aria-label={t("summaryLabel")} className="space-y-1 text-text">
              {changes.map((change) => (
                <li key={change.key} className="break-words">
                  {change.text}
                </li>
              ))}
            </ul>
          ) : (
            <span className="block text-text-muted">{t("nothingYet")}</span>
          )}
          {conflicts > 0 && (
            <span className="block border-l-2 border-border-em pl-2 text-text">
              {t("draftConflict", { count: conflicts })}
            </span>
          )}
          {isOverLimit && (
            <span className="block text-error">
              {t("overLimit", {
                max: MAX_MEDIA_UPDATE_BATCH,
                excess: count - MAX_MEDIA_UPDATE_BATCH,
              })}
            </span>
          )}
          {isUpdatingManyMedia && (
            <span className="block text-text-muted">{t("busy")}</span>
          )}
        </div>
        <div className="flex gap-2 phone-lg:justify-end">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-11 flex-1 px-4 phone-lg:flex-none"
            onClick={onClose}
          >
            {tGrid("cancel")}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            className="h-11 flex-1 px-4 phone-lg:flex-none"
            disabled={!canApply}
            onClick={handleApply}
          >
            {t("applyCount", { count })}
          </Button>
        </div>
      </div>
    </>
  );
}

/** Title, categories, location and visibility, changed on every selected media at once. */
export function BatchEditMediaDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Escape closes an open picker list first, not the whole dialog with it.
        onEscapeKeyDown={(e) => {
          if (
            e.target instanceof HTMLElement &&
            e.target.getAttribute("aria-expanded") === "true"
          ) {
            e.preventDefault();
          }
        }}
        className="left-4 right-4 z-100 mx-auto flex max-w-lg flex-col gap-0 overflow-x-hidden p-0"
      >
        <BatchEditMediaForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
