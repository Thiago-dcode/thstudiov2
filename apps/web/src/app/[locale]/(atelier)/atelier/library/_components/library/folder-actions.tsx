import type { UserFolderWithMediaCount } from "@repo/common-lib/types/user-folder";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/shadcn/popover";
import {
  FolderPlus,
  Images,
  PanelsTopLeft,
  Pencil,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { CreateFolderDialog } from "./create-folder-dialog";
import { DeleteFolderDialog } from "./delete-folder-dialog";
import { InitiateResourceDialog } from "./initiate-resource-folder-dialog";
import type { FolderResource } from "./media.params";
import { RenameFolderDialog } from "./rename-folder-dialog";

export function FolderActions({
  folder,
  open,
  parentTarget,
  trigger,
  onOpenChange,
}: {
  folder: UserFolderWithMediaCount;
  parentTarget?: {
    public_id: string;
    is_root: boolean;
  };
  open: boolean;
  trigger: ReactNode;
  onOpenChange: (open: boolean) => void;
}) {
  const tRename = useTranslations("atelier.library.renameFolder");
  const tDelete = useTranslations("atelier.library.deleteFolder");
  const tCreateFolder = useTranslations("atelier.library.createFolder");
  const tResource = useTranslations("atelier.library.folderResource");
  const [deleting, setDeleting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [creating, setCreating] = useState(false);
  const [resource, setResource] = useState<FolderResource>();
  const opener = useRef<HTMLButtonElement>(null);
  const startResource = (kind: FolderResource) => {
    setResource(kind);
    onOpenChange(false);
  };

  return (
    <>
      {/* A sibling of the link, not a child: nested, opening the menu would also open the folder. */}
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild ref={opener}>
          {trigger}
        </PopoverTrigger>
        <PopoverContent
          className="flex w-fit flex-col items-start justify-start p-2"
          onCloseAutoFocus={(event) => {
            if (resource) event.preventDefault();
          }}
        >
          {!folder.is_root ? (
            <Button
              variant="ghost"
              className="flex w-full flex-row items-center justify-start"
              onClick={() => {
                setRenaming(true);
                onOpenChange(false);
              }}
            >
              <Pencil aria-hidden className="size-4" />
              {tRename("open")}
            </Button>
          ) : null}

          <Button
            variant="ghost"
            className="flex w-full flex-row items-center justify-start"
            onClick={() => {
              setCreating(true);
              onOpenChange(false);
            }}
          >
            <FolderPlus aria-hidden className="size-4" />
            {tCreateFolder("open")}
          </Button>

          {!folder.is_root ? (
            <>
              {folder.totalMediaCount > 0 ? (
                <>
                  <Button
                    variant="ghost"
                    className="flex w-full flex-row items-center justify-start"
                    onClick={() => startResource("portfolio")}
                  >
                    <PanelsTopLeft aria-hidden className="size-4" />
                    {tResource("portfolio.action")}
                  </Button>
                  <Button
                    variant="ghost"
                    className="flex w-full flex-row items-center justify-start"
                    onClick={() => startResource("collection")}
                  >
                    <Images aria-hidden className="size-4" />
                    {tResource("collection.action")}
                  </Button>
                </>
              ) : null}
              <Button
                variant="ghost"
                className="flex w-full flex-row items-center justify-start text-error"
                onClick={() => setDeleting(true)}
              >
                <Trash2 aria-hidden className="size-4" />
                {tDelete("open")}
              </Button>
            </>
          ) : null}
        </PopoverContent>
      </Popover>

      <RenameFolderDialog
        folder={folder}
        open={renaming}
        onOpenChange={setRenaming}
      />
      <CreateFolderDialog
        folderFrom={folder}
        open={creating}
        onOpenChange={setCreating}
      />
      <DeleteFolderDialog
        open={deleting}
        onOpenChange={setDeleting}
        folder={folder}
        parentTarget={parentTarget}
      />
      {resource && (
        <InitiateResourceDialog
          folder={folder}
          resource={resource}
          onClose={() => setResource(undefined)}
          restoreFocus={() => opener.current?.focus()}
        />
      )}
    </>
  );
}
