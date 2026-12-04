"use client";

import { FOLDER_NAME_MAX_CHARS } from "@repo/common-lib/constants/limits";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/shadcn/dialog";
import { Input } from "@repo/ui/components/shadcn/input";
import { Label } from "@repo/ui/components/shadcn/label";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useId } from "react";
import type { useLibrary } from "./library";

type FolderNameHandler =
  | ReturnType<typeof useLibrary>["createFolder"]
  | ReturnType<typeof useLibrary>["renameFolder"];

/**
 * The one-field dialog shared by "new folder" and "rename": a name, validated by `handler`
 * (a `useHandleAction` from the library context). It closes on success; errors stay visible.
 */
export function FolderNameDialog({
  open,
  onOpenChange,
  handler,
  title,
  description,
  submitLabel,
  defaultName,
  hidden,
  trigger,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  handler: FolderNameHandler;
  title: string;
  description: string;
  submitLabel: string;
  defaultName?: string;
  /** Extra fields sent with the name, e.g. the `public_id` of the folder being renamed. */
  hidden?: Record<string, string>;
  trigger?: ReactNode;
}) {
  const tFields = useTranslations("fields");
  const { handleSubmit, isPending, errors, inputErrors, reset, success } =
    handler;
  const inputId = useId();
  const errorId = `${inputId}-error`;

  // A saved name closes the dialog (the page refreshes behind it); an error keeps it open.
  useEffect(() => {
    if (!success) return;
    onOpenChange(false);
    reset();
  }, [success, reset, onOpenChange]);

  const handleOpenChange = (next: boolean) => {
    if (isPending) return;
    if (!next) reset();
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="break-words">
            {description}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
          noValidate
        >
          {Object.entries(hidden ?? {}).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={inputId}>{tFields("name")}</Label>
            <Input
              id={inputId}
              name="name"
              defaultValue={defaultName}
              required
              maxLength={FOLDER_NAME_MAX_CHARS}
              autoComplete="off"
              autoFocus
              disabled={isPending}
              aria-invalid={inputErrors?.name ? true : undefined}
              aria-describedby={inputErrors?.name ? errorId : undefined}
            />
            {inputErrors?.name && (
              <p id={errorId} className="text-xs! text-error">
                {inputErrors.name}
              </p>
            )}
          </div>
          {errors && errors.length > 0 && (
            <p role="alert" className="text-xs! text-error">
              {errors.join(" ")}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={isPending}>
              {isPending && <Spinner className="size-4" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
