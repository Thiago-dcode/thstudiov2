import type {
  CreateJournalInput,
  FullJournal,
  JournalCategoryFilterItem,
  JournalIndexRequest,
  JournalListItem,
  PublicFullJournal,
  UpdateJournalInput,
} from "@repo/common-lib/types/journal";
import type { ApiResponse } from "@repo/common-lib/types/response";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { fetchApi } from "@/lib/facade/fetchApi";
import { BaseService } from "@/lib/services/base.service";

class JournalService extends BaseService {
  constructor() {
    super(fetchApi(), "journals");
  }

  /**
   * Lists published official platform journals (`is_official = true`, `is_active = true`),
   * sorted by publish date descending.
   */
  async findAllPublic(
    request?: JournalIndexRequest,
  ): Promise<ApiResponse<JournalListItem[]>> {
    return await this.fetchApi.get({
      resource: request ? queryParamBuilder("", request) : "",
    });
  }

  /**
   * Lists the categories that have at least one public official journal, for the index tabs.
   */
  async findPublicCategories(): Promise<
    ApiResponse<JournalCategoryFilterItem[]>
  > {
    return await this.fetchApi.get({ resource: "/categories" });
  }

  /**
   * Fetches a single official platform journal by slug. When `withNeighbours` is true,
   * includes the previous and next published official journals.
   */
  async findPublicBySlug(
    slug: string,
    options: { withNeighbours: true },
  ): Promise<ApiResponse<PublicFullJournal | null>>;
  async findPublicBySlug(
    slug: string,
    options?: { withNeighbours?: false },
  ): Promise<ApiResponse<FullJournal | null>>;
  async findPublicBySlug(
    slug: string,
    options?: { withNeighbours?: boolean },
  ): Promise<ApiResponse<FullJournal | PublicFullJournal | null>> {
    const base = `/${encodeURIComponent(slug)}`;
    return await this.fetchApi.get({
      resource: options?.withNeighbours ? `${base}?neighbours=true` : base,
    });
  }

  /**
   * Lists all journals owned by the signed-in session user (both active and drafts,
   * and both `is_official = false` and `is_official = true` for admins).
   */
  async findAllForOwner(
    request?: JournalIndexRequest,
  ): Promise<ApiResponse<JournalListItem[]>> {
    return await this.fetchApi.get({
      resource: queryParamBuilder("/mine", request),
      cacheOptions: { cache: "no-cache" },
    });
  }

  /**
   * Fetches a single journal owned by the signed-in session user (including drafts
   * and `is_official` posts for admins).
   */
  async findOneForOwner(
    slug: string,
    options?: { is_official?: boolean },
  ): Promise<ApiResponse<FullJournal>> {
    const base = `/mine/${encodeURIComponent(slug)}`;
    return await this.fetchApi.get({
      resource: options ? queryParamBuilder(base, options) : base,
      cacheOptions: { cache: "no-cache" },
    });
  }

  async create(
    body: CreateJournalInput | FormData,
  ): Promise<ApiResponse<FullJournal>> {
    return await this.fetchApi.post({ body });
  }

  async update(
    id: number,
    body: UpdateJournalInput | FormData,
  ): Promise<ApiResponse<FullJournal>> {
    return await this.fetchApi.patch({
      resource: `/${id}`,
      body,
    });
  }

  async delete(id: number): Promise<ApiResponse<{ deleted: true }>> {
    return await this.fetchApi.delete({
      resource: `/${id}`,
    });
  }
}

export default new JournalService();
