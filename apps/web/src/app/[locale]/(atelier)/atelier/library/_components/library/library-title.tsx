"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
} from "@repo/ui/components/shadcn/dropdown-menu";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useLibrary } from "./library";

/** An icon that opens a dialog to delete the open folder. The root can't be deleted. */
export function LibraryTitle() {
  const t = useTranslations("atelier.nav");
  const [open, setOpen] = useState(false);
  const { folder, isRoot } = useLibrary();

  const toggleDropdown = () => {
    setOpen((curr) => !curr);
  };

  if (isRoot) return null;

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <button
        type="button"
        className="flex items-center justify-center text-xl"
        onClick={() => {
          toggleDropdown();
        }}
      >
        {isRoot ? t("library") : folder.name}

        {!open ? <ChevronDown /> : <ChevronUp />}
      </button>

      <DropdownMenuContent>
        {/* <RenameFolderDialog
                    open={renaming}
                    onOpenChange={setRenaming}
                    title={tRename("title")}
                    description={tRename("description", { name: folder.name })}
                    submitLabel={tRename("submit")}
                    defaultName={folder.name}
                    folderPublicId={folder.public_id}
                /> */}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
