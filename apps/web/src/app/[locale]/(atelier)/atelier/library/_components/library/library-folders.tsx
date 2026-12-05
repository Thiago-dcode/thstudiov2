"use client";

import type { UserFolderWithMediaCount } from "@repo/common-lib/types/user-folder";
import { Folder, MoreVertical } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Link } from "@/i18n/navigation";
import { FolderActions } from "./folder-actions";
import { useLibrary } from "./library";

/** The open folder's subfolders. Opening one keeps the filters and sort, and resets the page. */
export function LibraryFolders() {
  const t = useTranslations("atelier.library");
  const { folders } = useLibrary();

  if (folders.length === 0) return null;

  return (
    <section aria-labelledby="library-folders" className="flex flex-col gap-3">
      <h2
        id="library-folders"
        className="text-xs! font-medium! uppercase tracking-wide text-text-muted"
      >
        {t("folders")}
      </h2>
      <ul className="grid grid-cols-2 gap-3 phone-lg:grid-cols-3 tablet:grid-cols-4 tablet-lg:grid-cols-5 laptop:grid-cols-6">
        {folders.map((folder) => (
          <li key={folder.public_id}>
            <FolderCard folder={folder} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const FolderCard = ({ folder }: { folder: UserFolderWithMediaCount }) => {
  const { folderHref } = useLibrary();
  const [open, setOpen] = useState(false);
  const t = useTranslations("atelier.library");

  return (
    <div className="group relative">
      <Link
        href={folderHref(folder)}
        className="surface-card flex min-h-11 items-center gap-3 p-3 pr-11 transition-colors hover:bg-fg-1 focus-visible:outline-2 focus-visible:outline-accent"
      >
        <Folder
          aria-hidden
          className="size-5 shrink-0 text-text-muted"
          // A folder's colour is the user's own choice, so it is data rather than a design token.
          style={folder.color ? { color: folder.color } : undefined}
        />
        <span className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium text-text">
            {folder.name}
          </span>
          <span className="text-[11px] text-text-muted">
            {t("mediaCount", { count: folder.totalMediaCount })}
          </span>
        </span>
      </Link>
      <FolderActions
        trigger={
          <button
            type="button"
            aria-label={t("folderActions", { name: folder.name })}
            className="absolute top-1/2 right-0 inline-flex size-11 -translate-y-1/2 cursor-pointer items-center justify-center text-text-muted transition-colors hover:text-text"
          >
            <MoreVertical aria-hidden className="size-4" />
          </button>
        }
        folder={folder}
        open={open}
        onOpenChange={setOpen}
      />
    </div>
  );
};
