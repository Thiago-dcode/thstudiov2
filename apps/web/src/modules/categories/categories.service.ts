import { CACHE_KEY_ACTIVE_CATEGORIES } from "@repo/common-lib/constants/cache";
import type {
  CategoryBase,
  CategoryIndexRequest,
} from "@repo/common-lib/types/category";
import type { ApiResponse } from "@repo/common-lib/types/response";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { fetchApi } from "@/lib/facade/fetchApi";
import { BaseService } from "@/lib/services/base.service";

class CategoryService extends BaseService {
  constructor() {
    super(fetchApi(), "categories");
  }

  async getAll(
    request?: CategoryIndexRequest,
  ): Promise<ApiResponse<CategoryBase[]>> {
    return await this.fetchApi.get({
      resource: request ? queryParamBuilder("", request) : "",
    });
  }

  /**
   * Public catalog of active categories (no thumbnails), localized by the request's
   * `[LANGUAGE_HEADER]` (which Next includes in its fetch Data Cache key). `isPublic` keeps the
   * cache key free of per-visitor session/UA/IP headers.
   */
  async getAllActive(): Promise<
    ApiResponse<Omit<CategoryBase, "thumbnail">[]>
  > {
    return await this.fetchApi.get({
      resource: "/active",
      isPublic: true,
      cacheOptions: {
        next: {
          revalidate: 60 * 60 * 24,
          tags: [CACHE_KEY_ACTIVE_CATEGORIES],
        },
      },
    });
  }

  /**
   * Authenticated admin fetch of active categories (including `is_internal_only` entries).
   * Never uses `isPublic` or the shared Next Data Cache so admin-only categories cannot leak
   * into public/anonymous caches.
   */
  async getAllActiveForAdmin(): Promise<
    ApiResponse<Omit<CategoryBase, "thumbnail">[]>
  > {
    return await this.fetchApi.get({
      resource: "/active",
      cacheOptions: {
        cache: "no-store",
      },
    });
  }
}

let CategoryServiceInstance: CategoryService | null = null;

export default (() => {
  if (!CategoryServiceInstance) {
    CategoryServiceInstance = new CategoryService();
  }
  return CategoryServiceInstance;
})();
