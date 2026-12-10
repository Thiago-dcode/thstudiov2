import type {
  Collection,
  CollectionIndexRequest,
  CreateCollectionPayload,
  OwnerCollection,
  UpdateCollectionPayload,
} from "@repo/common-lib/types/collection";
import type { HighlightCount } from "@repo/common-lib/types/general";
import type {
  ModuleStatus,
  ModuleStatusInput,
} from "@repo/common-lib/types/module-status";
import type { ApiResponse } from "@repo/common-lib/types/response";
import type {
  SortModuleItem,
  SortModulesInput,
  SortModulesResult,
} from "@repo/common-lib/types/sort-module";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { fetchApi } from "@/lib/facade/fetchApi";
import { BaseService } from "@/lib/services/base.service";

class CollectionService extends BaseService {
  constructor() {
    super(fetchApi(), "collections");
  }
  async findAll(
    request?: CollectionIndexRequest,
  ): Promise<ApiResponse<Collection[]>> {
    return await this.fetchApi.get({
      resource: request ? queryParamBuilder("", request) : "",
    });
  }
  /** The signed-in artist's own collections, empty ones included. Scoped by the session. */
  async findAllForOwner(
    request?: Omit<CollectionIndexRequest, "user_id">,
  ): Promise<ApiResponse<OwnerCollection[]>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder("/mine", request),
      cacheOptions: { cache: "no-cache" },
    });
  }
  async getHighlightCount(): Promise<ApiResponse<HighlightCount>> {
    return await this.fetchApi.get({ resource: "/highlight-count" });
  }
  async create(
    body: CreateCollectionPayload,
  ): Promise<ApiResponse<Collection>> {
    return await this.fetchApi.post({ body });
  }
  async update(
    id: number,
    body: UpdateCollectionPayload,
  ): Promise<ApiResponse<Collection>> {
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

export default new CollectionService();
