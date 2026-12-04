"use client";

import type { Media } from "@repo/common-lib/types/media";
import type { Pagination } from "@repo/common-lib/types/response";
import type {
  CreateUserFolderBody,
  MoveMediaToFolderResult,
  UserFolder,
  UserFolderContents,
  UserFolderWithMediaCount,
} from "@repo/common-lib/types/user-folder";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import { useRouter } from "@/i18n/navigation";
import { useHandleAction } from "@/modules/auth/hooks/useHandleAction";
import { createUserFolderAction } from "@/modules/user-folders/server-actions/create-user-folder.action";
import { moveMediaToFolderAction } from "@/modules/user-folders/server-actions/move-media-to-folder.action";
import { renameUserFolderAction } from "@/modules/user-folders/server-actions/rename-user-folder.action";
import { useSubscribeToUserNotification } from "@/modules/user-notifications/hooks/useSubscribeToUserNotification";
import type { FolderMediaCounts } from "./folder-media-counts";
import { withProcessingFirst } from "./library-media-actions";
import {
  MEDIA_PATH,
  type MediaListQuery,
  mediaListQueryParams,
} from "./media.params";

type CreateFolderHandler = ReturnType<
  typeof useHandleAction<CreateUserFolderBody, UserFolder>
>;

type RenameFolderHandler = ReturnType<
  typeof useHandleAction<{ public_id: string; name: string }, UserFolder>
>;

type MoveMediaHandler = ReturnType<
  typeof useHandleAction<
    { folder_public_id: string; media_ids: number[] },
    MoveMediaToFolderResult
  >
>;

type LibraryContextType = {
  /** The folder being shown, with its subfolders and the page of media the server loaded. */
  folder: UserFolderContents;
  /** The folder's direct subfolders, each with how many media it holds under the active filters. */
  folders: UserFolderWithMediaCount[];
  /** The folder's own media (not its subfolders'): the page loaded for the active filters. */
  media: Media[];
  /**
   * `media` plus this folder's processing uploads, kept current by realtime notifications. What the
   * grid shows, and the one to read a media's status from.
   */
  liveMedia: Media[];
  totalFoldersMedia: number;
  /** Page meta of `media`, `null` when the read wasn't paginated or failed. */
  pagination: Pagination | null;
  /** True for the user's root folder, which has no parent. */
  isRoot: boolean;
  /** The filters and sort in the URL (the page number is not part of it). */
  query: MediaListQuery;
  /** Whether a filter narrows the media (sorting doesn't: it never explains an empty grid). */
  hasActiveFilters: boolean;
  /** URL of a folder, keeping the filters but not the page. The root is always the library path. */
  folderHref: (
    target: FolderTarget,
    overrides?: Partial<MediaListQuery>,
  ) => string;
  /**
   * Creates a folder inside the open one, from a form with a `name` field (`handleSubmit`).
   * On success the page is refreshed, so the new folder shows with the others.
   */
  createFolder: CreateFolderHandler;
  /**
   * Renames a folder, from a form with `public_id` and `name` fields (`handleSubmit`). On success
   * the page is refreshed.
   */
  renameFolder: RenameFolderHandler;
  /**
   * Moves media into a folder, from a form with `folder_public_id` and `media_ids` (comma
   * separated) fields. On success the page is refreshed.
   */
  moveMedia: MoveMediaHandler;
  /** Every folder of the user (flat; `folder_id` links a child to its parent), for pickers. */
  allFolders: UserFolder[];
  /** Unfiltered media counts of the open folder and its subfolders, e.g. before deleting one. */
  folderMediaCounts: FolderMediaCounts;
  /** The owner's username, for alt-text fallbacks on cards. */
  username: string;
  /** First uploads still processing (no asset yet), shown apart. Root only. */
  processingMedia: Media[];
};

const LibraryContext = createContext<LibraryContextType | null>(null);

export const useLibrary = () => {
  const context = useContext(LibraryContext);
  if (!context) {
    throw new Error("useLibrary must be used within a LibraryProvider");
  }
  return context;
};

/** The path of a folder's page; the root folder lives at the library path itself. */
export type FolderTarget = Pick<UserFolder, "public_id" | "is_root">;

/** The path of a folder's page. The root never gets its own id in the URL: it is the library itself. */
export const libraryFolderPath = (target: FolderTarget) =>
  target.is_root ? MEDIA_PATH : `${MEDIA_PATH}/${target.public_id}`;

const NO_MEDIA: Media[] = [];

/**
 * The folder's media as it is now: the server's rows, then every realtime notification on top. A
 * new server render (folder, filter, page, a move) replaces the list.
 */
function useLiveMedia(
  folder: UserFolderContents,
  processingMedia: Media[],
): Media[] {
  // With no folder a media belongs to the root.
  const belongsHere = useCallback(
    (item: Media) =>
      item.folder_id == null ? folder.is_root : item.folder_id === folder.id,
    [folder.id, folder.is_root],
  );
  // Processing uploads are loaded for every folder; this one shows only its own.
  const loaded = useMemo(
    () =>
      withProcessingFirst(folder.media, processingMedia.filter(belongsHere)),
    [folder.media, processingMedia, belongsHere],
  );
  const [live, setLive] = useState({ loaded, list: loaded });
  // Reset while rendering, so nothing below ever paints the previous page's list.
  if (live.loaded !== loaded) setLive({ loaded, list: loaded });

  const update = useCallback(
    (next: (list: Media[]) => Media[]) =>
      setLive((prev) => ({ loaded: prev.loaded, list: next(prev.list) })),
    [],
  );

  /**
   * A media already shown is updated in place. One that isn't (just created, or just finished
   * processing) only joins the folder it belongs to; with no folder yet it belongs to the root.
   */
  const upsert = useCallback(
    (payload: Media) => {
      update((list) => {
        const index = list.findIndex((m) => m.id === payload.id);
        if (index !== -1) {
          // Filed elsewhere meanwhile (moved): it leaves this grid.
          if (payload.folder_id !== undefined && !belongsHere(payload)) {
            return list.filter((m) => m.id !== payload.id);
          }
          const next = [...list];
          // A notification's row lacks what only the page read carries (categories, usage counts).
          next[index] = { ...next[index], ...payload };
          return next;
        }
        return belongsHere(payload) ? [payload, ...list] : list;
      });
    },
    [belongsHere, update],
  );

  useSubscribeToUserNotification({
    callbackId: "library-media",
    createUpdateMediaCallback: upsert,
    generateMetadataMediaCallback: upsert,
    onDeleteMediaCallback: ({ id }) =>
      update((list) => list.filter((m) => m.id !== id)),
  });

  return live.loaded === loaded ? live.list : loaded;
}

/**
 * Holds what the library page loaded on the server. Only the media list is copied into state, to
 * follow realtime notifications (`liveMedia`); the rest is derived from the props, so opening
 * another folder, changing a filter or a revalidated server render replaces the contents without a
 * stale copy. Render it with `key={folder.public_id}` to also drop any state held below it when the
 * folder changes.
 */
export const LibraryProvider = ({
  folder,
  pagination = null,
  query,
  allFolders,
  folderMediaCounts,
  username,
  processingMedia = NO_MEDIA,
  children,
}: {
  folder: UserFolderContents;
  pagination?: Pagination | null;
  query: MediaListQuery;
  allFolders: UserFolder[];
  folderMediaCounts: FolderMediaCounts;
  username: string;
  processingMedia?: Media[];
  children: ReactNode;
}) => {
  const router = useRouter();
  const liveMedia = useLiveMedia(folder, processingMedia);
  const createFolder = useHandleAction<CreateUserFolderBody, UserFolder>({
    action: async (formData: FormData) =>
      createUserFolderAction({
        name: String(formData.get("name") ?? ""),
        // The root is never named by id: no parent means "in the root".
        parent_public_id: folder.is_root ? undefined : folder.public_id,
      }),
    afterAction: async (result) => {
      if (result.data) router.refresh();
    },
  });

  const renameFolder = useHandleAction<
    { public_id: string; name: string },
    UserFolder
  >({
    action: async (formData: FormData) =>
      renameUserFolderAction({
        public_id: String(formData.get("public_id") ?? ""),
        name: String(formData.get("name") ?? ""),
      }),
    afterAction: async (result) => {
      if (result.data) router.refresh();
    },
  });

  const moveMedia = useHandleAction<
    { folder_public_id: string; media_ids: number[] },
    MoveMediaToFolderResult
  >({
    action: async (formData: FormData) =>
      moveMediaToFolderAction({
        folder_public_id: String(formData.get("folder_public_id") ?? ""),
        media_ids: String(formData.get("media_ids") ?? "")
          .split(",")
          .filter(Boolean)
          .map(Number),
      }),
    afterAction: async (result) => {
      if (result.data) router.refresh();
    },
  });

  const value = useMemo<LibraryContextType>(
    () => ({
      folder,
      folders: folder.children,
      media: folder.media,
      liveMedia,
      pagination,
      totalFoldersMedia: folder.children.reduce(
        (prev, curr) => prev + curr.media_count,
        0,
      ),
      isRoot: folder.is_root,
      query,
      hasActiveFilters: Boolean(
        query.search || query.shape || query.media_type,
      ),
      // `mediaListQueryParams` never carries `page`, so a new folder or filter starts on page 1.
      folderHref: (target, overrides = {}) =>
        queryParamBuilder(
          libraryFolderPath(target),
          mediaListQueryParams({ ...query, ...overrides }),
        ),
      createFolder,
      renameFolder,
      moveMedia,
      allFolders,
      folderMediaCounts,
      username,
      processingMedia,
    }),
    [
      folder,
      liveMedia,
      pagination,
      query,
      createFolder,
      renameFolder,
      moveMedia,
      allFolders,
      folderMediaCounts,
      username,
      processingMedia,
    ],
  );

  return (
    <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
  );
};
