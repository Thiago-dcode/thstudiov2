"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { DeleteFolderDialog } from "./delete-folder-dialog";
import { useLibrary } from "./library";

/** An icon that opens a dialog to delete the open folder. The root can't be deleted. */
export function LibraryDeleteFolder() {
  const t = useTranslations("atelier.library.deleteFolder");
  const { folder, isRoot, folderMediaCounts } = useLibrary();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  if (isRoot) return null;

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-label={t("openCurrent")}
        title={t("openCurrent")}
        onClick={() => setOpen(true)}
        className="inline-flex size-11 shrink-0 items-center justify-center text-text-muted transition-colors hover:text-text"
      >
        <Trash2 aria-hidden className="size-5" />
      </button>
      <DeleteFolderDialog
        open={open}
        onOpenChange={setOpen}
        target={folder}
        mediaCount={folderMediaCounts.current}
        returnFocusRef={buttonRef}
      />
    </>
  );
}
