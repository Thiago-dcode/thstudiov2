import type { EntitySeoMetadata } from "@repo/common-lib/types/ai";
import type { ApiResponse } from "@repo/common-lib/types/response";
import type {
  FullService,
  PublicFullService,
  Service,
  ServiceIndexRequest,
} from "@repo/common-lib/types/service";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { fetchApi } from "@/lib/facade/fetchApi";
import { BaseService } from "@/lib/services/base.service";

class UserServiceService extends BaseService {
  constructor() {
    super(fetchApi(), "users");
  }

  async getById(
    userId: number,
    slug: string,
  ): Promise<ApiResponse<FullService | null>> {
    return await this.fetchApi.get({
      resource: `/${userId}/service/${slug}`,
    });
  }

  async getByUsername(
    username: string,
    slug: string,
  ): Promise<ApiResponse<FullService | null>> {
    return await this.fetchApi.get({
      resource: `/${username}/services/${slug}`,
    });
  }

  /** The public service page's read: the service plus its previous/next public neighbours. */
  async getByUsernameWithNeighbours(
    username: string,
    slug: string,
  ): Promise<ApiResponse<PublicFullService | null>> {
    return await this.fetchApi.get({
      resource: `/${username}/services/${slug}?neighbours=true`,
    });
  }

  async getSeoMetadata(
    username: string,
    slug: string,
    lang: string,
  ): Promise<ApiResponse<EntitySeoMetadata | null>> {
    return await this.fetchApi.get({
      resource: `/${username}/services/${slug}/metadata?lan=${lang}`,
    });
  }

  async getAllByUsername(
    username: string,
    filters?: Omit<ServiceIndexRequest, "user_id">,
  ): Promise<ApiResponse<Service[]>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder(`/${username}/services`, filters),
    });
  }
}

export default new UserServiceService();
