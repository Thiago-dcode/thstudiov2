import type {
  UpdateFolderMediaResult,
  UserFolderWithMediaCount,
} from "@repo/common-lib/types/user-folder";
import { Button } from "@repo/ui/components/shadcn/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@repo/ui/components/shadcn/popover";
import { toast } from "@repo/ui/sonner";
import {
  FolderPlus,
  Images,
  PanelsTopLeft,
  Pencil,
  SquarePen,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useRef, useState } from "react";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import {
  type UpdateFolderMediaActionInput,
  updateFolderMediaAction,
} from "@/modules/user-folders/server-actions/update-folder-media.action";
import { CreateFolderDialog } from "./create-folder-dialog";
import { DeleteFolderDialog } from "./delete-folder-dialog";
import {
  type FolderBatchEditApply,
  FolderBatchEditMediaDialog,
} from "./folder-batch-edit-media-dialog";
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
  const tBatchEdit = useTranslations("atelier.library.folderBatchEdit");
  const [deleting, setDeleting] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editingMedia, setEditingMedia] = useState(false);
  const [resource, setResource] = useState<FolderResource>();
  const opener = useRef<HTMLButtonElement>(null);
  const startResource = (kind: FolderResource) => {
    setResource(kind);
    onOpenChange(false);
  };

  // Owned here, not by the dialog, so the result still lands if the dialog is gone by then.
  const editInput = useRef<
    Omit<UpdateFolderMediaActionInput, "folder_public_id">
  >({
    include_children: false,
    update: {},
  });
  const { handleAction: applyFolderEdit, isPending: isEditingMedia } =
    useHandleAction<UpdateFolderMediaActionInput, UpdateFolderMediaResult>({
      action: async () =>
        updateFolderMediaAction({
          folder_public_id: folder.public_id,
          ...editInput.current,
        }),
      afterAction: async ({ data, errors, inputErrors }) => {
        if (!data) {
          toast.error(
            errors?.[0] ??
              Object.values(inputErrors ?? {})[0] ??
              tBatchEdit("failed"),
          );
          return;
        }
        // Queued, not applied: nothing to refresh yet. The result arrives as a notification.
        toast.success(tBatchEdit("queued"));
        setEditingMedia(false);
      },
    });
  const onApplyFolderEdit: FolderBatchEditApply = (input) => {
    editInput.current = input;
    void applyFolderEdit();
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
            if (resource || editingMedia) event.preventDefault();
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

          {folder.totalMediaCount > 0 ? (
            <Button
              variant="ghost"
              className="flex w-full flex-row items-center justify-start"
              disabled={isEditingMedia}
              aria-haspopup="dialog"
              onClick={() => {
                setEditingMedia(true);
                onOpenChange(false);
              }}
            >
              <SquarePen aria-hidden className="size-4" />
              {tBatchEdit("open")}
            </Button>
          ) : null}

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
      <FolderBatchEditMediaDialog
        folder={folder}
        open={editingMedia}
        onOpenChange={setEditingMedia}
        onApply={onApplyFolderEdit}
        isPending={isEditingMedia}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus();
        }}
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
