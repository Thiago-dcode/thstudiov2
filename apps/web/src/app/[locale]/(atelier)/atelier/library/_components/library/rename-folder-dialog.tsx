"use client";

import { FOLDER_NAME_MAX_CHARS } from "@repo/common-lib/constants/limits";
import type { UserFolder } from "@repo/common-lib/types/user-folder";
import { Errors } from "@repo/ui/components/custom/errors";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/shadcn/dialog";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { useTranslations } from "next-intl";
import { useEffect, useId } from "react";
import { useRouter } from "@/i18n/navigation";
import FormComponent from "@/lib/components/form-component";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { renameUserFolderAction } from "@/modules/user-folders/server-actions/rename-user-folder.action";

export type RenameFolderDialogHandle = {
  open: (returnFocusTo: HTMLElement | null) => void;
};

/** Owns the folder's rename state and dialog. */
export function RenameFolderDialog({
  folder,
  open,
  onOpenChange,
}: {
  folder: UserFolder;
  open: boolean;
  onOpenChange: (status: boolean) => void;
}) {
  const router = useRouter();
  const t = useTranslations("atelier.library.renameFolder");
  const tFields = useTranslations("fields");
  const inputId = useId();
  const errorId = `${inputId}-error`;

  const {
    handleSubmit,
    isPending,
    errors,
    inputErrors,
    reset,
    success,
    deleteInputErrorProperty,
  } = useHandleAction({
    action: async (formData: FormData) =>
      renameUserFolderAction({
        public_id: folder.public_id,
        name: String(formData.get("name") ?? ""),
      }),
    afterAction: async (result) => {
      if (result.data) {
        router.refresh();
        onOpenChange(false);
      }
    },
  });

  useEffect(() => {
    if (!success) return;
    onOpenChange(false);
    reset();
  }, [success, reset]);

  const handleOpenChange = (next: boolean) => {
    if (isPending) return;
    if (!next) reset();
    onOpenChange(next);
  };
  if (folder.is_root) return null;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription className="break-words">
            {t("description", { name: folder.name })}
          </DialogDescription>
        </DialogHeader>
        <FormComponent.Form
          onSubmit={handleSubmit}
          className="flex flex-col gap-4"
          noValidate
        >
          <FormComponent.Field>
            <FormComponent.LabelInput
              label={tFields("name")}
              htmlFor={inputId}
              id={inputId}
              name="name"
              defaultValue={folder.name}
              required
              maxLength={FOLDER_NAME_MAX_CHARS}
              autoComplete="off"
              autoFocus
              onChange={() => {
                deleteInputErrorProperty("name");
              }}
              disabled={isPending}
              aria-invalid={inputErrors?.name ? true : undefined}
              aria-describedby={inputErrors?.name ? errorId : undefined}
              error={inputErrors?.name}
            />
          </FormComponent.Field>
          {errors ? <Errors errors={errors} /> : null}
          <DialogFooter>
            <Button type="submit" disabled={isPending}>
              {isPending && <Spinner className="size-4" />}
              {t("submit")}
            </Button>
          </DialogFooter>
        </FormComponent.Form>
      </DialogContent>
    </Dialog>
  );
}
