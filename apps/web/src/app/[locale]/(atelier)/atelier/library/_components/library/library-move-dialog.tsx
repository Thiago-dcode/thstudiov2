"use client";

import { MAX_MEDIA_MOVE_BATCH } from "@repo/common-lib/constants/limits";
import type {
  CreateUserFolderBody,
  UserFolder,
} from "@repo/common-lib/types/user-folder";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import { Input } from "@repo/ui/components/shadcn/input";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { cn } from "@repo/ui/lib/utils";
import { toast } from "@repo/ui/sonner";
import {
  Check,
  ChevronRight,
  Folder,
  FolderPlus,
  Library as LibraryIcon,
  Search,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { useSelectMedia } from "@/modules/media/providers/select-media.provider";
import { createUserFolderAction } from "@/modules/user-folders/server-actions/create-user-folder.action";
import { FolderNameDialog } from "./folder-name-dialog";
import { useLibrary } from "./library";

type FolderRow = {
  folder: UserFolder;
  depth: number;
  path: string;
  /** Ids of the folders above this one, root first. */
  ancestors: number[];
  hasChildren: boolean;
};

/** Search results rendered at most: past this, the list asks for a narrower search. */
const MAX_SEARCH_RESULTS = 100;

/** The tree flattened depth-first (root first, siblings by name), with each folder's full path. */
function flattenTree(folders: UserFolder[], rootLabel: string): FolderRow[] {
  const byParent = new Map<number | null, UserFolder[]>();
  for (const folder of folders) {
    const key = folder.is_root ? null : folder.folder_id;
    byParent.set(key, [...(byParent.get(key) ?? []), folder]);
  }
  const rows: FolderRow[] = [];
  const walk = (
    parent: number | null,
    depth: number,
    path: string,
    ancestors: number[],
  ) => {
    const children = [...(byParent.get(parent) ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const folder of children) {
      const label = folder.is_root ? rootLabel : folder.name;
      const fullPath = path ? `${path} / ${label}` : label;
      rows.push({
        folder,
        depth,
        path: fullPath,
        ancestors,
        hasChildren: (byParent.get(folder.id)?.length ?? 0) > 0,
      });
      // `depth < 64` mirrors the API's guard: a broken tree can never loop here.
      if (depth < 64)
        walk(folder.id, depth + 1, fullPath, [...ancestors, folder.id]);
    }
  };
  walk(null, 0, "", []);
  return rows;
}

/**
 * "Move to": every folder of the user as a tree, the current one shown but not choosable.
 * Typing filters by name (matches show their full path). Moves the selected media on confirm.
 * A folder can be created on the spot, inside the chosen one (or the open one), and is then chosen.
 */
export function LibraryMoveDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("atelier.library.move");
  const tLibrary = useTranslations("atelier.library");
  const { folder: current, allFolders, moveMedia } = useLibrary();
  const { selectedMedia, selectionCount, unSelectAll } = useSelectMedia();
  const { handleSubmit, isPending, errors, reset, success, result } = moveMedia;
  const [search, setSearch] = useState("");
  const [targetId, setTargetId] = useState<string | null>(null);

  const rows = useMemo(
    () => flattenTree(allFolders, tLibrary("backToLibrary")),
    [allFolders, tLibrary],
  );

  /**
   * A big tree starts folded: only the root and the way down to the open folder are expanded,
   * so the list shows where you are and its neighbours, not every folder at once.
   */
  const initiallyExpanded = useMemo(() => {
    const here = rows.find((row) => row.folder.public_id === current.public_id);
    const root = rows.find((row) => row.folder.is_root);
    return new Set<number>([
      ...(root ? [root.folder.id] : []),
      ...(here?.ancestors ?? []),
    ]);
  }, [rows, current.public_id]);
  const [expanded, setExpanded] = useState(initiallyExpanded);
  // Only on opening: a refreshed tree (a folder just created here) must not fold the list again.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) setExpanded(initiallyExpanded);
    wasOpen.current = open;
  }, [open, initiallyExpanded]);

  const toggleExpanded = (id: number) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const term = search.trim().toLowerCase();
  // Searching looks through every folder, folded or not, and shows each match with its path.
  const matches = term
    ? rows.filter((row) => row.folder.name.toLowerCase().includes(term))
    : [];
  const visible = term
    ? matches.slice(0, MAX_SEARCH_RESULTS)
    : rows.filter((row) => row.ancestors.every((id) => expanded.has(id)));
  const target = rows.find((row) => row.folder.public_id === targetId);
  const tooMany = selectionCount > MAX_MEDIA_MOVE_BATCH;

  const tCreate = useTranslations("atelier.library.createFolder");
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  // A new folder goes inside the chosen destination; with none chosen, inside the open folder.
  const parent = target?.folder ?? current;
  const createFolder = useHandleAction<CreateUserFolderBody, UserFolder>({
    action: async (formData: FormData) =>
      createUserFolderAction({
        name: String(formData.get("name") ?? ""),
        // The root is never named by id: no parent means "in the root".
        parent_public_id: parent.is_root ? undefined : parent.public_id,
      }),
    afterAction: async (created) => {
      if (!created.data) return;
      const parentRow = rows.find(
        (row) => row.folder.public_id === parent.public_id,
      );
      if (parentRow) {
        setExpanded(
          (prev) =>
            new Set([...prev, ...parentRow.ancestors, parentRow.folder.id]),
        );
      }
      setSearch("");
      // Chosen right away; its row shows once the refreshed tree arrives.
      setTargetId(created.data.public_id);
      router.refresh();
    },
  });

  // Done: say where things went, drop the selection, close. The page refreshes behind it.
  useEffect(() => {
    if (!success || !result?.data) return;
    toast.success(
      t("moved", {
        count: result.data.moved,
        folder: target?.path ?? "",
      }),
    );
    unSelectAll();
    onOpenChange(false);
    reset();
  }, [success, result, target, t, unSelectAll, onOpenChange, reset]);

  const handleOpenChange = (next: boolean) => {
    if (isPending) return;
    if (!next) {
      reset();
      setSearch("");
      setTargetId(null);
    }
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="flex max-h-[min(36rem,calc(100dvh-2rem))] flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("title", { count: selectionCount })}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-text-muted" />
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("search")}
              aria-label={t("search")}
              className="h-10 pl-8 text-sm!"
            />
          </div>
          <FolderNameDialog
            open={creating}
            onOpenChange={setCreating}
            handler={createFolder}
            title={tCreate("title")}
            description={
              parent.is_root
                ? tCreate("descriptionRoot")
                : tCreate("description", { name: parent.name })
            }
            submitLabel={tCreate("submit")}
            trigger={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                disabled={isPending}
                aria-label={tCreate("open")}
                title={tCreate("open")}
                className="size-11 shrink-0 text-text-muted hover:text-text"
              >
                <FolderPlus aria-hidden className="size-5" />
              </Button>
            }
          />
        </div>

        <div
          role="radiogroup"
          aria-label={t("destination")}
          className="-mx-2 min-h-40 flex-1 overflow-y-auto px-2"
        >
          {visible.length === 0 ? (
            <p className="py-8 text-center text-sm! text-text-muted">
              {t("noMatch")}
            </p>
          ) : (
            visible.map(({ folder, depth, path, hasChildren }) => {
              const isCurrent = folder.public_id === current.public_id;
              const isChosen = folder.public_id === targetId;
              const isExpanded = expanded.has(folder.id);
              const label = folder.is_root
                ? tLibrary("backToLibrary")
                : folder.name;
              return (
                <div
                  key={folder.public_id}
                  className={cn(
                    "flex items-center transition-colors",
                    isChosen ? "bg-accent/10" : "hover:bg-fg-1",
                    isCurrent && "hover:bg-transparent",
                  )}
                  style={
                    term ? undefined : { paddingLeft: `${depth * 1.25}rem` }
                  }
                >
                  {/* Folding is its own control, so choosing a folder never opens or closes it. */}
                  {!term && hasChildren ? (
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      aria-label={t(isExpanded ? "collapse" : "expand", {
                        name: label,
                      })}
                      onClick={() => toggleExpanded(folder.id)}
                      className="flex size-11 shrink-0 items-center justify-center text-text-muted transition-colors hover:text-text"
                    >
                      <ChevronRight
                        aria-hidden
                        className={cn(
                          "size-4 transition-transform duration-150",
                          isExpanded && "rotate-90",
                        )}
                      />
                    </button>
                  ) : (
                    !term && <span aria-hidden className="size-11 shrink-0" />
                  )}
                  <button
                    type="button"
                    role="radio"
                    aria-checked={isChosen}
                    disabled={isCurrent || isPending}
                    onClick={() => setTargetId(folder.public_id)}
                    className={cn(
                      "flex min-h-11 min-w-0 flex-1 items-center gap-2.5 pr-2 text-left text-sm text-text",
                      term && "pl-2",
                      isCurrent && "cursor-not-allowed opacity-50",
                    )}
                  >
                    {folder.is_root ? (
                      <LibraryIcon
                        aria-hidden
                        className="size-4 shrink-0 text-text-muted"
                      />
                    ) : (
                      <Folder
                        aria-hidden
                        className="size-4 shrink-0 text-text-muted"
                        style={
                          folder.color ? { color: folder.color } : undefined
                        }
                      />
                    )}
                    <span className="min-w-0 flex-1 truncate" title={path}>
                      {term ? path : label}
                    </span>
                    {isCurrent && (
                      <span className="shrink-0 text-[11px] text-text-muted">
                        {t("current")}
                      </span>
                    )}
                    {isChosen && (
                      <Check
                        aria-hidden
                        className="size-4 shrink-0 text-accent"
                      />
                    )}
                  </button>
                </div>
              );
            })
          )}
          {matches.length > MAX_SEARCH_RESULTS && (
            <p className="py-3 text-center text-xs! text-text-muted">
              {t("moreMatches", { count: MAX_SEARCH_RESULTS })}
            </p>
          )}
        </div>

        {(tooMany || (errors && errors.length > 0)) && (
          <p role="alert" className="text-xs! text-error">
            {tooMany
              ? t("tooMany", { max: MAX_MEDIA_MOVE_BATCH })
              : errors?.join(" ")}
          </p>
        )}

        <form onSubmit={handleSubmit}>
          <input type="hidden" name="folder_public_id" value={targetId ?? ""} />
          <input
            type="hidden"
            name="media_ids"
            value={selectedMedia.map((media) => media.id).join(",")}
          />
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => handleOpenChange(false)}
              disabled={isPending}
            >
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!target || !selectionCount || tooMany || isPending}
            >
              {isPending && <Spinner className="size-4" />}
              {target
                ? t("submitTo", {
                    folder: target.folder.is_root
                      ? tLibrary("backToLibrary")
                      : target.folder.name,
                  })
                : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
