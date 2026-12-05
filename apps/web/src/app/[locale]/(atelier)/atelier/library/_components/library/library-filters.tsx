"use client";

import { SQL_ORDER_DIRECTIONS } from "@repo/common-lib/constants/database";
import { ENUMS } from "@repo/common-lib/constants/enums";
import { MEDIA_ORDER_BY_COLUMNS } from "@repo/common-lib/constants/media";
import type { SqlOrderDirection } from "@repo/common-lib/types/database";
import type { MediaOrderBy } from "@repo/common-lib/types/media";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from "@repo/ui/components/shadcn/drawer";
import { Input } from "@repo/ui/components/shadcn/input";
import { Select } from "@repo/ui/components/shadcn/select";
import { cn } from "@repo/ui/lib/utils";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "@/i18n/navigation";
import { useLibrary } from "./library";
import type {
  MediaListQuery,
  MediaShapeFilter,
  MediaTypeFilter,
} from "./media.params";

/** Every column in both directions, so each option reads as one complete choice. */
const SORT_OPTIONS = MEDIA_ORDER_BY_COLUMNS.flatMap((orderBy) =>
  [...SQL_ORDER_DIRECTIONS]
    .reverse()
    .map((order) => ({ orderBy, order, value: `${orderBy}:${order}` })),
);

/**
 * One icon on the title line that opens a panel from the right with everything that narrows or
 * orders the open folder: search, shape, type, sort and "clear all". Every change navigates within
 * the same folder and starts again from page 1; the filters narrow its media and its subfolders'
 * counts. A dot on the icon says a filter is active even with the panel closed.
 */
function useFilters() {
  const t = useTranslations("atelier.media.search");
  const tMedia = useTranslations("atelier.media");
  const tLibrary = useTranslations("atelier.library");
  const router = useRouter();
  const { folder, query, hasActiveFilters, folderHref } = useLibrary();
  const [value, setValue] = useState(query.search ?? "");
  const [isPending, startTransition] = useTransition();
  // The URL is the source of truth: back/forward or a cleared filter must show in the box.
  useEffect(() => {
    setValue(query.search ?? "");
  }, [query.search]);

  const navigate = (overrides: Partial<MediaListQuery>) => {
    startTransition(() => {
      router.push(folderHref(folder, overrides));
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigate({ search: value.trim() || undefined });
  };

  const handleClearSearch = () => {
    setValue("");
    navigate({ search: undefined });
  };

  const handleClearAll = () => {
    setValue("");
    navigate({ search: undefined, shape: undefined, media_type: undefined });
  };

  const handleSortChange = (sort: string) => {
    const option = SORT_OPTIONS.find((o) => o.value === sort);
    if (option) navigate({ order_by: option.orderBy, order: option.order });
  };

  return {
    t,
    tMedia,
    tLibrary,
    query,
    hasActiveFilters,
    value,
    setValue,
    isPending,
    handleSubmit,
    handleClearSearch,
    handleClearAll,
    handleSortChange,
    navigate,
  };
}

type Filters = ReturnType<typeof useFilters>;

/** Search box, shape, type, sort and "clear all" — laid out in a row (inline) or a column (panel). */
function Controls({
  f,
  inline,
  onSearched,
}: {
  f: Filters;
  inline?: boolean;
  onSearched?: () => void;
}) {
  const { t, tMedia, tLibrary, query, value, setValue, isPending, navigate } =
    f;
  const selectClass = "h-8 w-fit";
  return (
    <div
      className={cn(
        "flex flex-col gap-2 justify-end ",
        isPending && "opacity-60",
      )}
    >
      <div className="flex flex-row items-center justify-between">
        <form
          onSubmit={(e) => {
            f.handleSubmit(e);
            onSearched?.();
          }}
          className={cn("relative", inline ? "w-64" : "w-full")}
          role="search"
        >
          <Search className="pointer-events-none absolute top-1/2 left-2.5 z-30 size-4 -translate-y-1/2 text-text-muted" />
          <Input
            type="search"
            aria-label={t("placeholder")}
            placeholder={t("placeholder")}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={cn(
              "pl-9 [&::-webkit-search-cancel-button]:hidden",
              inline ? "h-9 text-xs!" : "h-10 text-sm!",
            )}
            disabled={isPending}
          />
          {value && (
            <button
              type="button"
              onClick={f.handleClearSearch}
              aria-label={t("clearSearch")}
              className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center text-text-muted transition-colors hover:text-text"
            >
              <X className="size-4" />
            </button>
          )}
        </form>
        {f.hasActiveFilters && (
          <Button
            type="button"
            variant="ghost"
            onClick={f.handleClearAll}
            disabled={isPending}
            className="h-9 self-start px-2 text-xs font-medium text-text-muted hover:bg-fg-2 hover:text-text"
          >
            <X className="size-3.5" />
            {tLibrary("clearAllFilters")}
          </Button>
        )}
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        <Select
          aria-label={t("shapeGroupLabel")}
          value={query.shape ?? ""}
          disabled={isPending}
          onChange={(e) =>
            navigate({
              shape: (e.target.value || undefined) as
                | MediaShapeFilter
                | undefined,
            })
          }
          className={selectClass}
        >
          <option value="">{t("allShapes")}</option>
          {ENUMS.MEDIA_SHAPE.map((shape) => (
            <option key={shape} value={shape}>
              {t(`shape.${shape}`)}
            </option>
          ))}
        </Select>

        <Select
          aria-label={t("typeGroupLabel")}
          value={query.media_type ?? ""}
          disabled={isPending}
          onChange={(e) =>
            navigate({
              media_type: (e.target.value || undefined) as
                | MediaTypeFilter
                | undefined,
            })
          }
          className={selectClass}
        >
          <option value="">{t("allTypes")}</option>
          {ENUMS.MEDIA_TYPE.map((mediaType) => (
            <option key={mediaType} value={mediaType}>
              {tMedia(`mediaType.${mediaType}`)}
            </option>
          ))}
        </Select>

        <Select
          aria-label={t("sortLabel")}
          value={`${query.order_by}:${query.order}`}
          disabled={isPending}
          onChange={(e) => f.handleSortChange(e.target.value)}
          className={selectClass}
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {t(`sort.${sortKey(option.orderBy, option.order)}`)}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

/** Tablet and up: the controls sit in a row under the title, as they always did. */
export function LibrarySearch() {
  const f = useFilters();
  return (
    <div className="hidden tablet:block">
      <Controls f={f} inline />
    </div>
  );
}

/**
 * Phones: one icon beside the folder icon opens the same controls in a panel from the right.
 * A dot on it says a filter is active while the panel is closed.
 */
export function LibraryFilters() {
  const f = useFilters();
  const [open, setOpen] = useState(false);
  // The drawer renders after mount (its generated ids differ between server and client).
  const [isMounted, setIsMounted] = useState(false);
  useEffect(() => setIsMounted(true), []);
  const { tLibrary, hasActiveFilters } = f;

  const trigger = (
    <button
      type="button"
      aria-label={tLibrary("openFilters")}
      title={tLibrary("openFilters")}
      className="relative inline-flex size-11 tablet:hidden shrink-0 items-center justify-center text-text-muted transition-colors hover:text-text"
    >
      <SlidersHorizontal aria-hidden className="size-5" />
      {hasActiveFilters && (
        <span
          aria-hidden
          className="absolute top-2.5 right-2.5 size-2 rounded-full bg-accent"
        />
      )}
    </button>
  );

  if (!isMounted) return trigger;

  return (
    <Drawer direction="right" open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>{trigger}</DrawerTrigger>
      <DrawerContent className="mt-0 border-0 bg-bg sm:max-w-sm [&>div:first-child]:hidden">
        <DrawerHeader>
          <DrawerTitle>{tLibrary("filters")}</DrawerTitle>
        </DrawerHeader>
        <div className="overflow-y-auto px-4 pb-6">
          {/* A search ends the task: show its results. The selects keep the panel open. */}
          <Controls f={f} onSearched={() => setOpen(false)} />
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function sortKey(orderBy: MediaOrderBy, order: SqlOrderDirection) {
  return `${orderBy}_${order.toLowerCase() as Lowercase<SqlOrderDirection>}` as const;
}
