import type {
  GetAllUserMediaQueryParams,
  Media,
} from "@repo/common-lib/types/media";
import type { ApiResponse } from "@repo/common-lib/types/response";
import type {
  CreateUserFolderBody,
  DeleteUserFolderQuery,
  DeleteUserFolderResult,
  MoveMediaToFolderBody,
  MoveMediaToFolderResult,
  RenameUserFolderBody,
  UpdateFolderMediaInput,
  UpdateFolderMediaResult,
  UserFolder,
  UserFolderContents,
  UserFolderMediaQueryParams,
} from "@repo/common-lib/types/user-folder";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { fetchApi } from "@/lib/facade/fetchApi";
import { webLogger } from "@/lib/logging/logger";
import { BaseService } from "@/lib/services/base.service";

/**
 * Server-side reads of the owner's media folders (`users/:id/root-folder`,
 * `users/:id/folders/:public_id`). Owner-only on the API, so never cached: a folder's contents
 * change on every upload, move or rename, and the response carries short-lived signed asset URLs.
 *
 * `params` are the media list's filters (search, shape, type, order, paging…): they narrow the
 * folder's `media` and subtree totals. The direct media page meta comes back as `pagination`.
 */
class UserFoldersService extends BaseService {
  constructor() {
    super(fetchApi(), "users", (resource, statusCode) => {
      const [path, query] = resource.split("?");
      if (path.endsWith("/media") || new URLSearchParams(query).has("search"))
        return;
      // Transport errors can carry the URL. Keep the diagnostic, not the raw error.
      webLogger.warn("Folder read unavailable", {
        operation: path.endsWith("/folders")
          ? "user-folder-picker"
          : "user-folder-contents",
        status_code: statusCode,
      });
    });
  }

  /** The user's root folder with its media and subfolders. */
  async getRoot(
    userId: number,
    params?: GetAllUserMediaQueryParams,
  ): Promise<ApiResponse<UserFolderContents>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder(`/${userId}/root-folder`, params),
      cacheOptions: { cache: "no-cache" },
    });
  }

  /** One of the user's folders, by its public UUID, with its media and subfolders. */
  async getByPublicId(
    userId: number,
    publicId: string,
    params?: GetAllUserMediaQueryParams,
  ): Promise<ApiResponse<UserFolderContents>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder(`/${userId}/folders/${publicId}`, params),
      cacheOptions: { cache: "no-cache" },
    });
  }

  /** Eligible media in one folder, optionally including descendants and active list filters. */
  async getFolderMedia(
    userId: number,
    publicId: string,
    query?: UserFolderMediaQueryParams,
  ): Promise<ApiResponse<Media[]>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder(
        `/${userId}/folders/${publicId}/media`,
        query,
      ),
      cacheOptions: { cache: "no-cache" },
    });
  }

  /** Creates a folder inside `body.parent_public_id`, or in the user's root without one. */
  async create(
    userId: number,
    body: CreateUserFolderBody,
  ): Promise<ApiResponse<UserFolder>> {
    return await this.fetchApi.post({ resource: `/${userId}/folders`, body });
  }

  /** Renames one of the user's folders (never the root). */
  async rename(
    userId: number,
    publicId: string,
    body: RenameUserFolderBody,
  ): Promise<ApiResponse<UserFolder>> {
    return await this.fetchApi.patch({
      resource: `/${userId}/folders/${publicId}`,
      body,
    });
  }

  /**
   * Deletes one of the user's folders (never the root) and every folder under it. Their media is
   * deleted too (`delete_items`) or moved to the root.
   */
  async delete(
    userId: number,
    publicId: string,
    query: DeleteUserFolderQuery,
  ): Promise<ApiResponse<DeleteUserFolderResult>> {
    return await this.fetchApi.delete({
      resource: `/${userId}/folders/${publicId}?delete_items=${query.delete_items}`,
    });
  }

  /** Every folder of the user, flat (`folder_id` links a child to its parent), root first. */
  async getAll(userId: number): Promise<ApiResponse<UserFolder[]>> {
    return await this.fetchApi.get({
      resource: `/${userId}/folders`,
      cacheOptions: { cache: "no-cache" },
    });
  }

  /** Moves some of the user's media into their folder `publicId`. */
  async moveMedia(
    userId: number,
    publicId: string,
    body: MoveMediaToFolderBody,
  ): Promise<ApiResponse<MoveMediaToFolderResult>> {
    return await this.fetchApi.patch({
      resource: `/${userId}/folders/${publicId}/media`,
      body,
    });
  }

  /**
   * Applies the same changes to every live media in the user's folder `publicId` (and its
   * subfolders with `include_children`). Busy and blocked media are skipped and only counted.
   */
  async updateMedia(
    userId: number,
    publicId: string,
    body: UpdateFolderMediaInput,
  ): Promise<ApiResponse<UpdateFolderMediaResult>> {
    return await this.fetchApi.patch({
      resource: `/${userId}/folders/${publicId}/media/batch`,
      body,
    });
  }
}

export default new UserFoldersService();
