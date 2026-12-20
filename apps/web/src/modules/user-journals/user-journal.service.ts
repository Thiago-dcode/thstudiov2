import type {
  FullJournal,
  JournalCategoryFilterItem,
  JournalIndexRequest,
  JournalListItem,
  PublicFullJournal,
} from "@repo/common-lib/types/journal";
import type { ApiResponse } from "@repo/common-lib/types/response";
import { queryParamBuilder } from "@repo/common-lib/utils/query-builder";
import { fetchApi } from "@/lib/facade/fetchApi";
import { BaseService } from "@/lib/services/base.service";

class UserJournalService extends BaseService {
  constructor() {
    super(fetchApi(), "users");
  }

  async getAllByUsername(
    username: string,
    request?: JournalIndexRequest,
  ): Promise<ApiResponse<JournalListItem[]>> {
    const base = `/${encodeURIComponent(username)}/journals`;
    return await this.fetchApi.get({
      resource: request ? queryParamBuilder(base, request) : base,
    });
  }

  /** The artist's public categories (those with at least one public journal). */
  async getCategoriesByUsername(
    username: string,
  ): Promise<ApiResponse<JournalCategoryFilterItem[]>> {
    return await this.fetchApi.get({
      resource: `/${encodeURIComponent(username)}/journal-categories`,
    });
  }

  async getByUsernameAndSlug(
    username: string,
    slug: string,
  ): Promise<ApiResponse<FullJournal | null>> {
    return await this.fetchApi.get({
      resource: `/${encodeURIComponent(username)}/journals/${encodeURIComponent(slug)}`,
    });
  }

  /** Public journal article read: the full journal plus its previous/next public neighbours. */
  async getByUsernameWithNeighbours(
    username: string,
    slug: string,
  ): Promise<ApiResponse<PublicFullJournal | null>> {
    return await this.fetchApi.get({
      resource: `/${encodeURIComponent(username)}/journals/${encodeURIComponent(slug)}?neighbours=true`,
    });
  }
}

export default new UserJournalService();
