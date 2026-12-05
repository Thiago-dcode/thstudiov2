"use client";

import type { UserFolder } from "@repo/common-lib/types/user-folder";
import { Select } from "@repo/ui/components/shadcn/select";
import { useTranslations } from "next-intl";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

type UploadFolderContextType = {
  /** Every folder of the user, flat (`folder_id` links a child to its parent). */
  folders: UserFolder[];
  /** The folder uploads go to unless another is picked: the one the library has open. */
  defaultFolderPublicId: string;
  /** Adds a folder created from the upload dialog, so it shows before the page refresh lands. */
  addFolder: (folder: UserFolder) => void;
};

const UploadFolderContext = createContext<UploadFolderContextType | null>(null);

/** Null outside the library: the upload dialog then offers no folder and the API uses the root. */
export const useUploadFolder = () => useContext(UploadFolderContext);

export const UploadFolderProvider = ({
  folders,
  defaultFolderPublicId,
  children,
}: {
  folders: UserFolder[];
  defaultFolderPublicId: string;
  children: ReactNode;
}) => {
  const [created, setCreated] = useState<UserFolder[]>([]);
  const addFolder = useCallback(
    (folder: UserFolder) =>
      setCreated((prev) =>
        prev.some((f) => f.public_id === folder.public_id)
          ? prev
          : [...prev, folder],
      ),
    [],
  );
  // The server list wins once it includes the folder; the local copy only bridges the refresh.
  const allFolders = useMemo(() => {
    const known = new Set(folders.map((f) => f.public_id));
    return [...folders, ...created.filter((f) => !known.has(f.public_id))];
  }, [folders, created]);
  const value = useMemo(
    () => ({ folders: allFolders, defaultFolderPublicId, addFolder }),
    [allFolders, defaultFolderPublicId, addFolder],
  );
  return (
    <UploadFolderContext.Provider value={value}>
      {children}
    </UploadFolderContext.Provider>
  );
};

type PathRow = { folder: UserFolder; path: string };

/** The folders in tree order (root first, siblings by name), each labelled with its full path. */
function folderPaths(folders: UserFolder[], rootLabel: string): PathRow[] {
  const byParent = new Map<number | null, UserFolder[]>();
  for (const folder of folders) {
    const key = folder.is_root ? null : folder.folder_id;
    byParent.set(key, [...(byParent.get(key) ?? []), folder]);
  }
  const rows: PathRow[] = [];
  const walk = (parent: number | null, path: string, depth: number) => {
    const children = [...(byParent.get(parent) ?? [])].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const folder of children) {
      const fullPath = `${path ? `${path} / ` : ""}${folder.is_root ? rootLabel : folder.name}`;
      rows.push({ folder, path: fullPath });
      if (depth < 64) walk(folder.id, fullPath, depth + 1);
    }
  };
  walk(null, "", 0);
  return rows;
}

/**
 * Picks the folder an upload goes to. `value` is a folder's public id, or `null` when the staged
 * files disagree (the select then shows a "Different folders" placeholder until one is chosen).
 */
export function UploadFolderSelect({
  id,
  value,
  onChange,
  className,
}: {
  id?: string;
  value: string | null;
  onChange: (publicId: string) => void;
  className?: string;
}) {
  const t = useTranslations("atelier.media.upload");
  const tLibrary = useTranslations("atelier.library");
  const upload = useUploadFolder();
  const rows = useMemo(
    () => folderPaths(upload?.folders ?? [], tLibrary("backToLibrary")),
    [upload?.folders, tLibrary],
  );
  if (!upload) return null;

  return (
    <Select
      id={id}
      value={value ?? ""}
      onChange={(e) => e.target.value && onChange(e.target.value)}
      className={className ?? "h-9 w-full text-xs!"}
    >
      {value === null && (
        <option value="" disabled>
          {t("folderMixed")}
        </option>
      )}
      {rows.map(({ folder, path }) => (
        <option key={folder.public_id} value={folder.public_id}>
          {path}
        </option>
      ))}
    </Select>
  );
}

/** The path of one folder, for showing where files are going. */
export function useFolderPath(publicId: string | null | undefined) {
  const tLibrary = useTranslations("atelier.library");
  const upload = useUploadFolder();
  return useMemo(
    () =>
      publicId
        ? folderPaths(upload?.folders ?? [], tLibrary("backToLibrary")).find(
            (row) => row.folder.public_id === publicId,
          )?.path
        : undefined,
    [publicId, upload?.folders, tLibrary],
  );
}
