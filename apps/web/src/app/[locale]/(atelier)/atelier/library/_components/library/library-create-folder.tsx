"use client";

import { FolderPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FolderNameDialog } from "./folder-name-dialog";
import { useLibrary } from "./library";

/** An icon that opens a dialog to create a folder inside the open one (`createFolder`). */
export function LibraryCreateFolder() {
  const t = useTranslations("atelier.library.createFolder");
  const { folder, createFolder } = useLibrary();
  const [open, setOpen] = useState(false);

  return (
    <FolderNameDialog
      open={open}
      onOpenChange={setOpen}
      handler={createFolder}
      title={t("title")}
      description={
        folder.is_root
          ? t("descriptionRoot")
          : t("description", { name: folder.name })
      }
      submitLabel={t("submit")}
      trigger={
        <button
          type="button"
          aria-label={t("open")}
          title={t("open")}
          className="inline-flex size-11 shrink-0 items-center justify-center text-text-muted transition-colors hover:text-text"
        >
          <FolderPlus aria-hidden className="size-5" />
        </button>
      }
    />
  );
}
