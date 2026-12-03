"use client";

import type {
  DeleteUserFolderResult,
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
import { Label } from "@repo/ui/components/shadcn/label";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { toast } from "@repo/ui/sonner";
import { useTranslations } from "next-intl";
import {
  type FormEvent,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "@/i18n/navigation";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { deleteUserFolderAction } from "@/modules/user-folders/server-actions/delete-user-folder.action";
import { useLibrary } from "./library";

/** Typed to confirm deleting a folder that holds media. A constant, so no locale translates it. */
const CONFIRM_PHRASE = "DELETE FOLDER";

type DeleteMode = "move" | "delete";

type DeleteFolderInput = { public_id: string; delete_items: boolean };

/**
 * Confirms deleting a folder and its subfolders. With media in it (or an unknown count) the user
 * picks what happens to the media and types the phrase; an empty folder only asks to confirm, and
 * always moves, so media that arrived meanwhile is never deleted.
 */
export function DeleteFolderDialog({
  open,
  onOpenChange,
  target,
  mediaCount,
  returnFocusRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: Pick<UserFolder, "public_id" | "name">;
  /** Unfiltered media in the folder and its subfolders; `null` when unknown. */
  mediaCount: number | null;
  /** The control that opened the dialog, focused again when it closes. */
  returnFocusRef: RefObject<HTMLButtonElement | null>;
}) {
  const t = useTranslations("atelier.library.deleteFolder");
  const router = useRouter();
  const { folder, folderHref } = useLibrary();
  const [mode, setMode] = useState<DeleteMode>("move");
  const [phrase, setPhrase] = useState("");
  const [isRefreshing, startRefresh] = useTransition();
  const phraseId = useId();

  const hasMedia = mediaCount !== 0;
  const phraseMatches = !hasMedia || phrase === CONFIRM_PHRASE;

  const refresh = () => startRefresh(() => router.refresh());

  const { handleSubmit, isPending, errors, inputErrors, reset, result } =
    useHandleAction<DeleteFolderInput, DeleteUserFolderResult>({
      action: async (formData: FormData) =>
        deleteUserFolderAction({
          public_id: target.public_id,
          delete_items: formData.get("delete_items") === "true",
        }),
      afterAction: async ({ data }) => {
        if (!data) return;
        // Kept open: confirming again retries what is left.
        if (data.status === "incomplete") {
          refresh();
          return;
        }
        if (data.status === "queued") toast.success(t("queued"));
        else if (data.moved > 0) {
          toast.success(t("moved", { count: data.moved }));
        } else toast.success(t("deleted"));
        close();
        if (target.public_id !== folder.public_id) {
          refresh();
          return;
        }
        // The open folder is going away: leave without refreshing its URL (it would 404), and
        // replace it so Back doesn't return to it.
        const parent = folder.breadcrumb.at(-2);
        router.replace(folderHref(parent ?? { public_id: "", is_root: true }));
      },
    });

  function close() {
    reset();
    setMode("move");
    setPhrase("");
    onOpenChange(false);
  }

  // Once per opening: reload the page's data, so the count shown is current.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) startRefresh(() => router.refresh());
    wasOpen.current = open;
  }, [open, router]);

  const handleOpenChange = (next: boolean) => {
    if (isPending) return;
    if (next) onOpenChange(true);
    else close();
  };

  const canSubmit = phraseMatches && !isPending && !isRefreshing;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    void handleSubmit(event);
  };

  const incomplete =
    !isPending && result?.data?.status === "incomplete" ? result.data : null;
  const messages = [...(errors ?? []), ...Object.values(inputErrors ?? {})];

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="inset-x-4 grid-cols-[minmax(0,1fr)] sm:max-w-md"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocusRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">
            {t("description", { name: target.name })}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-1 text-sm text-text">
          <p className="text-sm!">
            {mediaCount === null
              ? t("unknownCount")
              : t("itemCount", { count: mediaCount })}
          </p>
          <p className="text-sm! text-text-muted">{t("subfolders")}</p>
        </div>

        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <input
            type="hidden"
            name="delete_items"
            value={String(hasMedia && mode === "delete")}
          />
          {hasMedia && (
            <>
              <fieldset disabled={isPending} className="flex flex-col gap-2">
                <legend className="mb-2 text-sm font-medium text-text">
                  {t("optionsLegend")}
                </legend>
                <DeleteModeOption
                  value="move"
                  checked={mode === "move"}
                  onSelect={setMode}
                  label={t("move")}
                  hint={t("moveHint")}
                />
                <DeleteModeOption
                  value="delete"
                  checked={mode === "delete"}
                  onSelect={setMode}
                  label={t("delete")}
                  hint={t("deleteHint")}
                />
              </fieldset>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={phraseId}>
                  {t("phraseLabel", { phrase: CONFIRM_PHRASE })}
                </Label>
                <Input
                  id={phraseId}
                  value={phrase}
                  onChange={(event) => setPhrase(event.target.value)}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  disabled={isPending}
                />
              </div>
            </>
          )}

          {incomplete && (
            <p role="alert" className="text-xs! text-error">
              {incomplete.errors.length > 0
                ? t("incompleteFailed", {
                    failed: incomplete.errors.length,
                    deleted: incomplete.deleted.length,
                  })
                : t("incompleteNewItems")}
            </p>
          )}
          {!isPending && messages.length > 0 && (
            <p
              role="alert"
              className="text-xs! text-error [overflow-wrap:anywhere]"
            >
              {messages.join(" ")}
            </p>
          )}

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="ghost"
              className="min-h-11"
              onClick={() => handleOpenChange(false)}
              disabled={isPending}
            >
              {t("cancel")}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              className="min-h-11"
              disabled={!canSubmit}
            >
              {(isPending || isRefreshing) && <Spinner className="size-4" />}
              {isPending
                ? t("deleting")
                : isRefreshing
                  ? t("checking")
                  : t("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteModeOption({
  value,
  checked,
  onSelect,
  label,
  hint,
}: {
  value: DeleteMode;
  checked: boolean;
  onSelect: (value: DeleteMode) => void;
  label: string;
  hint: string;
}) {
  const id = useId();
  const hintId = `${id}-hint`;

  return (
    <div className="relative flex min-h-11 items-start gap-3 border border-fg-2 p-3 has-checked:border-text-muted has-checked:bg-fg-1">
      <input
        id={id}
        type="radio"
        name="mode"
        value={value}
        checked={checked}
        onChange={() => onSelect(value)}
        aria-describedby={hintId}
        className="mt-0.5 size-4 shrink-0 accent-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      />
      <div className="flex min-w-0 flex-col gap-1">
        {/* The label's overlay makes the whole row the radio's target. */}
        <label
          htmlFor={id}
          className="cursor-pointer text-sm font-medium text-text after:absolute after:inset-0"
        >
          {label}
        </label>
        <p id={hintId} className="text-xs! text-text-muted">
          {hint}
        </p>
      </div>
    </div>
  );
}
