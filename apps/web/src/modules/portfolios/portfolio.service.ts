import type { HighlightCount } from "@repo/common-lib/types/general";
import type {
  ModuleStatus,
  ModuleStatusInput,
} from "@repo/common-lib/types/module-status";
import type {
  CreatePortfolioPayload,
  FullPortfolio,
  OwnerPortfolio,
  Portfolio,
  PortfolioIndexRequest,
  UpdatePortfolioPayload,
} from "@repo/common-lib/types/portfolio";
import type { ApiResponse } from "@repo/common-lib/types/response";
import type {
  SortModuleItem,
  SortModulesInput,
  SortModulesResult,
} from "@repo/common-lib/types/sort-module";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { landingCache } from "@/lib/config";
import { fetchApi } from "@/lib/facade/fetchApi";
import { BaseService } from "@/lib/services/base.service";

class PortfolioService extends BaseService {
  constructor() {
    super(fetchApi(), "portfolios");
  }
  async findAll(
    request?: PortfolioIndexRequest,
  ): Promise<ApiResponse<Portfolio[]>> {
    return await this.fetchApi.get({
      resource: request ? queryParamBuilder("", request) : "",
    });
  }
  /**
   * The signed-in artist's own portfolios, empty ones included (`has_visible_media` says whether
   * the public sees them). The API scopes by the session, so there is no `user_id`.
   */
  async findAllForOwner(
    request?: Omit<PortfolioIndexRequest, "user_id">,
  ): Promise<ApiResponse<OwnerPortfolio[]>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder("/mine", request),
      cacheOptions: { cache: "no-cache" },
    });
  }
  /**
   * Public portfolios in any of `categories`, for marketing pages (the discipline landings). Same
   * public, cached treatment as the other landing fetches: no visitor headers, so one cached copy serves everyone.
   */
  async findPublicByCategories(
    categories: string[],
    perPage: number,
  ): Promise<ApiResponse<Portfolio[]>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder("", {
        categories,
        per_page: perPage,
        page: 1,
      }),
      isPublic: true,
      cacheOptions: landingCache(`portfolios-by-category-${categories[0]}`),
    });
  }
  async getHighlightCount(): Promise<ApiResponse<HighlightCount>> {
    return await this.fetchApi.get({ resource: "/highlight-count" });
  }
  /**
   * Public, admin-curated portfolio on the homepage. Not cached in Next: the API's shared Redis
   * entry is the only cache, and the API drops it when the featured portfolio is edited. A Next
   * data cache lives per web replica, so a `revalidateTag` would only clear one of them and the
   * other could serve (and get the edge to re-cache) the old portfolio.
   */
  async getFeatured(): Promise<ApiResponse<FullPortfolio | null>> {
    return await this.fetchApi.get({
      resource: "/featured",
      isPublic: true,
      cacheOptions: { cache: "no-store" },
    });
  }
  async create(body: CreatePortfolioPayload): Promise<ApiResponse<Portfolio>> {
    return await this.fetchApi.post({ body });
  }
  async update(
    id: number,
    body: UpdatePortfolioPayload,
  ): Promise<ApiResponse<Portfolio>> {
    return await this.fetchApi.patch({
      resource: `/${id}`,
      body,
    });
  }
  async sort(items: SortModuleItem[]): Promise<ApiResponse<SortModulesResult>> {
    return await this.fetchApi.patch({
      resource: "/sort",
      body: { items } satisfies SortModulesInput,
    });
  }
  async updateStatus(
    id: number,
    body: ModuleStatusInput,
  ): Promise<ApiResponse<ModuleStatus>> {
    return await this.fetchApi.patch({
      resource: `/${id}/status`,
      body,
    });
  }
  async delete(id: number): Promise<ApiResponse<void>> {
    return await this.fetchApi.delete({ resource: `/${id}` });
  }
}

export default new PortfolioService();
