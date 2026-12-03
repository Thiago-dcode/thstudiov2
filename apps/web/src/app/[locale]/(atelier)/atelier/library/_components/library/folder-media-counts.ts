import type { ApiResponse } from "@repo/common-lib/types/response";
import type { UserFolderContents } from "@repo/common-lib/types/user-folder";

/** How much media folders hold, their subfolders' included, with no filter applied. */
export type FolderMediaCounts = {
  /** The open folder's whole subtree; `null` when it couldn't be counted. */
  current: number | null;
  /** Each direct subfolder's subtree, by `public_id`. A missing one couldn't be counted. */
  children: Record<string, number>;
};

/** Reads the counts from an unfiltered, paginated read of a folder (`null`: the read threw). */
export function folderMediaCounts(
  response: ApiResponse<UserFolderContents> | null,
): FolderMediaCounts {
  if (!response?.data) return { current: null, children: {} };

  const { children } = response.data;
  const own = response.pagination?.total_count;
  return {
    current:
      own === undefined
        ? null
        : children.reduce((total, child) => total + child.media_count, own),
    children: Object.fromEntries(
      children.map((child) => [child.public_id, child.media_count]),
    ),
  };
}
