"use client";

import { FOLDER_NAME_MAX_CHARS } from "@repo/common-lib/constants/limits";
import type {
  CreateUserFolderBody,
  UserFolder,
} from "@repo/common-lib/types/user-folder";
import { Button } from "@repo/ui/components/shadcn/button";
import { Input } from "@repo/ui/components/shadcn/input";
import { Label } from "@repo/ui/components/shadcn/label";
import { Spinner } from "@repo/ui/components/shadcn/spinner";
import { FolderPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useRouter } from "@/i18n/navigation";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { useMedia } from "@/modules/media/providers/media.provider";
import { createUserFolderAction } from "@/modules/user-folders/server-actions/create-user-folder.action";
import { useFolderPath, useUploadFolder } from "./upload-folder";

/**
 * "New folder" for the upload settings. Creates the folder inside `parentPublicId` and sends every
 * staged file there, so the user never leaves the upload dialog. Inline on purpose: a nested
 * dialog would fight the upload dialog's stacking and its mobile sizing.
 */
export function CreateFolderInline({
  parentPublicId,
}: {
  /** The folder the new one goes into: the shared destination, else the library's open folder. */
  parentPublicId: string;
}) {
  const t = useTranslations("atelier.media.upload");
  const tFolder = useTranslations("atelier.library.createFolder");
  const tFields = useTranslations("fields");
  const router = useRouter();
  const upload = useUploadFolder();
  const { updateStagedCreateInputs } = useMedia();
  const parentPath = useFolderPath(parentPublicId);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const inputId = useId();
  const errorId = `${inputId}-error`;

  const { handleSubmit, isPending, errors, inputErrors, reset } =
    useHandleAction<CreateUserFolderBody, UserFolder>({
      action: async (formData: FormData) =>
        createUserFolderAction({
          name: String(formData.get("name") ?? ""),
          parent_public_id: parentPublicId,
        }),
      afterAction: async (result) => {
        if (!result.data) return;
        const folder = result.data;
        upload?.addFolder(folder);
        updateStagedCreateInputs(() => ({
          folder_public_id: folder.public_id,
        }));
        router.refresh();
        setName("");
        reset();
        setOpen(false);
      },
    });

  if (!upload) return null;

  if (!open) {
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="min-h-11 w-full justify-start gap-2 px-0 text-xs! font-medium text-text hover:bg-transparent hover:underline underline-offset-2 tablet:min-h-0"
        aria-expanded={false}
        onClick={() => setOpen(true)}
      >
        <FolderPlus aria-hidden className="size-4" />
        {tFolder("open")}
      </Button>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-2">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={inputId} className="text-xs! font-medium text-text">
          {tFields("name")}
        </Label>
        <Input
          id={inputId}
          name="name"
          required
          maxLength={FOLDER_NAME_MAX_CHARS}
          autoComplete="off"
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          disabled={isPending}
          className="min-h-11 text-sm tablet:min-h-9"
          aria-invalid={inputErrors?.name ? true : undefined}
          aria-describedby={
            inputErrors?.name
              ? errorId
              : parentPath
                ? `${inputId}-hint`
                : undefined
          }
        />
        {parentPath && !inputErrors?.name && (
          <span id={`${inputId}-hint`} className="text-xs text-text-muted">
            {t("folderCreateIn", { folder: parentPath })}
          </span>
        )}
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
      <div className="flex gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 flex-1 tablet:min-h-9 tablet:flex-none"
          disabled={isPending}
          onClick={() => {
            setName("");
            reset();
            setOpen(false);
          }}
        >
          {t("folderCreateCancel")}
        </Button>
        <Button
          type="submit"
          size="sm"
          className="min-h-11 flex-1 tablet:min-h-9 tablet:flex-none"
          disabled={isPending || name.trim().length === 0}
        >
          {isPending && <Spinner className="size-4" />}
          {tFolder("submit")}
        </Button>
      </div>
    </form>
  );
}
