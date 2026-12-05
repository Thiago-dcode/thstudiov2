"use client";

import { FOLDER_NAME_MAX_CHARS } from "@repo/common-lib/constants/limits";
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
import { Label } from "@repo/ui/components/shadcn/label";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { useTranslations } from "next-intl";
import { useEffect, useId } from "react";
import { useRouter } from "@/i18n/navigation";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { createUserFolderAction } from "@/modules/user-folders/server-actions/create-user-folder.action";

/** Creates a folder in the open library folder, or in the supplied parent folder. */
export function CreateFolderDialog({
  open,
  onOpenChange,
  folderFrom,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Omit to use the open library folder; pass null to create at the root. */
  folderFrom?: UserFolder;
  onCreated?: (folder: UserFolder) => void | Promise<void>;
}) {
  const router = useRouter();
  const tFolder = useTranslations("atelier.library.createFolder");
  const tFields = useTranslations("fields");
  const inputId = useId();
  const errorId = `${inputId}-error`;

  const { handleSubmit, isPending, errors, inputErrors, reset, success } =
    useHandleAction<CreateUserFolderBody, UserFolder>({
      action: async (formData: FormData) =>
        createUserFolderAction({
          name: String(formData.get("name") ?? ""),
          parent_public_id: folderFrom?.public_id,
        }),
      afterAction: async (result) => {
        if (!result.data) return;
        router.refresh();
        await onCreated?.(result.data);
      },
    });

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
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{tFolder("title")}</DialogTitle>
          <DialogDescription className="break-words">
            {folderFrom && !folderFrom.is_root
              ? tFolder("description", { name: folderFrom.name })
              : tFolder("descriptionRoot")}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
          noValidate
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={inputId}>{tFields("name")}</Label>
            <Input
              id={inputId}
              name="name"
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
              {tFolder("submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
