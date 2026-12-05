"use client";

import { FolderPlus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { CreateFolderDialog } from "./create-folder-dialog";
import { useLibrary } from "./library";

/** An icon that opens a dialog to create a folder inside the open folder. */
export function LibraryCreateFolder() {
  const t = useTranslations("atelier.library.createFolder");
  const { folder } = useLibrary();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        onClick={() => {
          setOpen((prev) => !prev);
        }}
        type="button"
        aria-label={t("open")}
        title={t("open")}
        className="inline-flex size-11 shrink-0 items-center justify-center text-text-muted transition-colors hover:text-text cursor-pointer"
      >
        <FolderPlus aria-hidden className="size-5" />
      </button>
      <CreateFolderDialog
        open={open}
        onOpenChange={setOpen}
        folderFrom={folder}
      />
    </>
  );
}
