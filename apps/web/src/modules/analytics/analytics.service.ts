import type { ApiResponse } from "@repo/common-lib/types/response";
import type { ClaimMilestonesResponse } from "@repo/common-lib/types/user-milestone";
import { fetchApi } from "@/lib/facade/fetchApi";
import { BaseService } from "@/lib/services/base.service";

class AnalyticsService extends BaseService {
  constructor() {
    super(fetchApi(), "analytics");
  }

  /**
   * Marks the session user's unclaimed milestones (last 7 days) as sent and returns them. No body:
   * the api reads the user from the bearer token, so nobody can claim another user's rows.
   */
  async claimMilestones(): Promise<ApiResponse<ClaimMilestonesResponse>> {
    return await this.fetchApi.post({
      resource: "milestones/claim",
      cacheOptions: { cache: "no-store" },
    });
  }
}

let AnalyticsServiceInstance: AnalyticsService | null = null;

export default (() => {
  if (!AnalyticsServiceInstance) {
    AnalyticsServiceInstance = new AnalyticsService();
  }
  return AnalyticsServiceInstance;
})();
