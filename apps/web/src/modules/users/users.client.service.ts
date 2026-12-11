"use client";

import { MAX_MEDIA_UPLOAD_FILES } from "@repo/common-lib/constants/limits";
import type { CreateMediaUploadUrl, Media } from "@repo/common-lib/types/media";
import type { ApiResponse } from "@repo/common-lib/types/response";
import type { CreateUserImageUploadUrlInput } from "@repo/common-lib/types/user";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { clientFetchApi } from "@/lib/facade/clientFetchApi";
import { ClientBaseService } from "@/lib/services/client-base.service";

/**
 * Browser-side twin of `users.service.ts`, covering only what must run from the page: the
 * presigned URL an avatar or banner is PUT to before `updateUserAction` claims it, and the
 * uploads still processing.
 */
class UsersClientService extends ClientBaseService {
  constructor() {
    super(clientFetchApi(), "users");
  }

  async createImageUploadUrl(
    id: number,
    body: CreateUserImageUploadUrlInput,
  ): Promise<ApiResponse<CreateMediaUploadUrl>> {
    return await this.send(() =>
      this.fetchApi.post({ resource: `/${id}/upload-url`, body }),
    );
  }

  /** The user's first uploads that are still processing. */
  async getProcessingMedia(id: number): Promise<ApiResponse<Media[]>> {
    return await this.send(() =>
      this.fetchApi.get({
        resource: queryParamBuilder(`/${id}/media`, {
          page: 1,
          per_page: MAX_MEDIA_UPLOAD_FILES,
          completed: false,
          failed: false,
          paginated: true,
        }),
        cacheOptions: { cache: "no-cache" },
      }),
    );
  }
}

export default new UsersClientService();
