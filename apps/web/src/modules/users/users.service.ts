import type { AboutPage } from "@repo/common-lib/types/about-page";
import type { Address } from "@repo/common-lib/types/address";
import type { CategoryBase } from "@repo/common-lib/types/category";
import type {
  GetAllUserMediaQueryParams,
  Media,
} from "@repo/common-lib/types/media";
import type { FullPlan } from "@repo/common-lib/types/plan";
import type { FullPlanSubscription } from "@repo/common-lib/types/plan-subscription";
import type { ProfileStatus } from "@repo/common-lib/types/profile-status";
import type { ApiResponse } from "@repo/common-lib/types/response";
import type {
  AccountDeletionCodeResult,
  AccountDeletionRequestResult,
  ArtistCard,
  ArtistIndexRequest,
  BaseUser,
  PublicCompactUser,
  RequestAccountDeletionInput,
  UpdateUserInputWithAssets,
  UpdateUserPasswordInput,
  User,
  UserMetrics,
  UserProfile,
} from "@repo/common-lib/types/user";
import type { UserData } from "@repo/common-lib/types/user-data";
import type { UserExtraData } from "@repo/common-lib/types/user-extra-data";
import type { UsernameRedirect } from "@repo/common-lib/types/username-history";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import type { CacheOptions } from "@repo/frontend-lib/fetch/http-client";
import { landingCache } from "@/lib/config";
import { fetchApi } from "@/lib/facade/fetchApi";
import { BaseService } from "@/lib/services/base.service";

export class UserService extends BaseService {
  constructor() {
    super(fetchApi(), "users");
  }

  async getOne(id: number): Promise<ApiResponse<User>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder(`${id}`),
    });
  }
  async update(
    id: number,
    data: UpdateUserInputWithAssets,
  ): Promise<ApiResponse<BaseUser>> {
    return await this.fetchApi.patch({
      resource: `${id}`,
      body: data,
    });
  }
  async getAllCategories(id: number): Promise<ApiResponse<CategoryBase[]>> {
    return await this.fetchApi.get({
      resource: `${id}/categories`,
      cacheOptions: {
        cache: "force-cache",
        next: {
          tags: [`user-${id}`],
        },
      },
    });
  }

  async getAllMedia(
    id: number,
    params?: GetAllUserMediaQueryParams,
  ): Promise<ApiResponse<Media[]>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder(`${id}/media`, params),
      cacheOptions: {
        cache: "no-cache",
      },
    });
  }
  async getAboutPage(username: string): Promise<ApiResponse<AboutPage>> {
    return await this.fetchApi.get({
      resource: `${username}/about-page`,
    });
  }
  async getExtraData(id: number): Promise<ApiResponse<UserExtraData>> {
    return await this.fetchApi.get({
      resource: `${id}/extra-data`,
    });
  }
  async getActivePlan(id: number): Promise<ApiResponse<FullPlan>> {
    return await this.fetchApi.get({
      resource: `${id}/plan`,
    });
  }
  async getActiveSubscription(
    userId: number,
  ): Promise<ApiResponse<FullPlanSubscription>> {
    return await this.fetchApi.get({ resource: `${userId}/subscription` });
  }
  /**
   * The atelier's data in one call (metrics, benefit, review prompt). Never cached: the benefit
   * and the review state change without a tag this app would revalidate.
   */
  async data(id: number): Promise<ApiResponse<UserData>> {
    return await this.fetchApi.get({
      resource: `${id}/data`,
      cacheOptions: { cache: "no-store" },
    });
  }

  async metrics(id: number): Promise<ApiResponse<UserMetrics>> {
    return await this.fetchApi.get({
      resource: `${id}/metrics`,
      cacheOptions: {
        cache: "default",
        next: {
          tags: [`subscription-${id}`, `user-${id}`],
        },
      },
    });
  }
  async closeProfileStatus(id: number): Promise<ApiResponse<ProfileStatus>> {
    return await this.fetchApi.post({
      resource: `${id}/profile-status/close`,
    });
  }
  async updatePassword(
    id: number,
    data: UpdateUserPasswordInput,
  ): Promise<ApiResponse<BaseUser>> {
    return await this.fetchApi.post({
      resource: `${id}/password`,
      body: data,
    });
  }
  async sendDeletionCode(
    id: number,
  ): Promise<ApiResponse<AccountDeletionCodeResult>> {
    return await this.fetchApi.post({
      resource: `${id}/deletion/code`,
    });
  }
  async requestDeletion(
    id: number,
    data: RequestAccountDeletionInput,
  ): Promise<ApiResponse<AccountDeletionRequestResult>> {
    return await this.fetchApi.post({
      resource: `${id}/deletion`,
      body: data,
    });
  }
  async cancelDeletion(
    id: number,
  ): Promise<ApiResponse<{ deletion_requested_at: null }>> {
    return await this.fetchApi.delete({
      resource: `${id}/deletion`,
    });
  }
  async deactivate(id: number): Promise<ApiResponse<{ is_active: boolean }>> {
    return await this.fetchApi.post({
      resource: `${id}/deactivate`,
    });
  }
  async reactivate(id: number): Promise<ApiResponse<{ is_active: boolean }>> {
    return await this.fetchApi.post({
      resource: `${id}/reactivate`,
    });
  }

  async getProfile(username: string): Promise<ApiResponse<UserProfile>> {
    return await this.fetchApi.get({
      resource: `profile/${username}`,
    });
  }
  async getCompact(username: string): Promise<ApiResponse<PublicCompactUser>> {
    return await this.fetchApi.get({
      resource: `compact/${username}`,
    });
  }

  /**
   * Public + cached deliberately. `resolveUsername` calls this on every artist page view
   * to decide whether to redirect or `notFound()`, and without `isPublic` the per-visitor `Authorization`/IP headers make
   * each visitor a separate Next data-cache entry — so every page view was a fresh origin
   * request for a boolean the API already caches for 7 days, and the API's throttle, not
   * its load, is what visitors hit first.
   *
   * The 30-minute window is strictly fresher than that 7-day server-side cache, so this
   * cannot serve anything staler than the uncached call already did.
   */
  async usernameExists(username: string): Promise<ApiResponse<boolean>> {
    return await this.fetchApi.get({
      resource: `exists/${username}`,
      isPublic: true,
      cacheOptions: landingCache(`user-exists-${username}`),
    });
  }

  /**
   * The current username behind a reserved old one, or `null`. Only asked once `usernameExists`
   * said no, so a live artist page never pays for it.
   *
   * Never cached, here or in the API: the answer depends on the owner still being public, and an
   * admin ban or a deactivation never passes through the web to expire a cached copy, so it would
   * keep revealing a hidden account's new name.
   */
  async usernameRedirect(
    username: string,
  ): Promise<ApiResponse<UsernameRedirect>> {
    return await this.fetchApi.get({
      resource: `username-redirect/${username}`,
      isPublic: true,
      cacheOptions: { cache: "no-store" },
    });
  }

  async address(id: number): Promise<ApiResponse<Address>> {
    return await this.fetchApi.get({
      resource: `${id}/address`,
      cacheOptions: {
        cache: "default",
        next: {
          tags: [`address-${id}`],
        },
      },
    });
  }

  /**
   * `cacheOptions` is a parameter, not a hardcoded value: this also backs the paginated artist
   * search, which must stay uncached. Only the landing page's fixed `is_featured` query opts in.
   */
  async findAll(
    params: ArtistIndexRequest,
    cacheOptions?: CacheOptions,
  ): Promise<ApiResponse<ArtistCard[]>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder("", params),
      isPublic: true,
      cacheOptions,
    });
  }
}

let UserServiceInstance: UserService | null = null;

export default (() => {
  if (!UserServiceInstance) {
    UserServiceInstance = new UserService();
  }
  return UserServiceInstance;
})();
