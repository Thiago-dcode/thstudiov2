import type { ApiResponse } from "@repo/common-lib/types/response";
import type { UserFolderContents } from "@repo/common-lib/types/user-folder";

/** Unfiltered subtree totals by public id. A missing entry is unknown, not empty. */
export type FolderMediaCounts = Partial<Record<string, number>>;

/** Reads the counts from an unfiltered, paginated read of a folder (`null`: the read threw). */
export function folderMediaCounts(
  response: ApiResponse<UserFolderContents> | null,
): FolderMediaCounts {
  const counts: FolderMediaCounts = {};
  if (response?.data) {
    for (const folder of [response.data, ...response.data.children]) {
      if (
        Number.isSafeInteger(folder.totalMediaCount) &&
        folder.totalMediaCount >= 0
      ) {
        counts[folder.public_id] = folder.totalMediaCount;
      }
    }
  }
  return counts;
}
